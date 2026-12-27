/**
 * Money by hand, one booking at a time.
 *
 * settle() is the heart: from the booking's state and the money that really
 * moved, it works out what should be paid next and makes the open rows match.
 * It can run any number of times, so a crash halfway is repaired by the next
 * call. Every change to a booking's money happens under that booking's lock.
 */
const Booking = require('../../models/Booking');
const ManualPayment = require('../../models/ManualPayment');
const ManualLedgerEntry = require('../../models/ManualLedgerEntry');
const AdminAudit = require('../../models/AdminAudit');
const User = require('../../models/User');
const config = require('../../config/manualPayments');
const { destinationCoolingMs } = require('../../config/payments');
const { calculatePlatformFee, calculateCancellationFee } = require('../../config/fees');
const { withLock } = require('../../utils/jobLock');
const logger = require('../../utils/logger');

const PROVIDER = 'manual_mpesa';
const CODE = /^[A-Z][A-Z0-9]{9}$/;
const { IN, OUT } = ManualPayment;
const WORKING = ['accepted', 'en_route', 'arrived', 'in_progress', 'paused', 'completed'];
const DONE = ['verified', 'payment_pending', 'paid'];
const FIELDS = 'bookingNumber status paymentProvider customer technician pricing.totalAmount depositAmount timeSlot scheduledDate cancellation dispute manualSettlement payment serviceType serviceCategory';

class ManualPaymentError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const id = (v) => String(v?._id || v || '');
const cleanCode = (v) => String(v || '').replace(/\s/g, '').toUpperCase();
const kes = (n) => `KES ${Number(n).toLocaleString('en-KE')}`;
const sum = (rows, purposes) => rows.filter((r) => r.status === 'confirmed' && purposes.includes(r.purpose)).reduce((t, r) => t + r.amount, 0);
/** What the technician gets from an amount, after our fee and its VAT. */
const share = (gross) => (gross > 0 ? Math.max(0, Math.floor(calculatePlatformFee(gross).technicianPayout)) : 0);

async function locked(bookingId, fn) {
  for (let i = 0; i < 60; i += 1) {
    const out = await withLock(`manual:${bookingId}`, 30 * 1000, fn);
    if (!out.skipped) return out.result;
    await new Promise((r) => setTimeout(r, 50 + Math.random() * 50));
  }
  throw new ManualPaymentError(409, 'BUSY', 'Someone else is changing this booking. Try again.');
}

// ---- what should happen next -------------------------------------------------

const totalOf = (b) => Math.ceil(b.pricing?.totalAmount || 0);
const depositOf = (b) => Math.min(totalOf(b), Math.ceil((totalOf(b) * config.depositPercent) / 100));

/** How much is still to be moved for each purpose. null = leave that purpose alone. */
function targets(b, rows) {
  const received = sum(rows, IN);
  const left = { deposit: 0, balance: 0, payout: 0, refund: 0 };
  const out = (technicianGross, refund) => {
    left.payout = Math.max(0, share(technicianGross) - sum(rows, ['payout']));
    left.refund = Math.max(0, refund - sum(rows, ['refund']));
  };
  if (b.status === 'disputed') return { deposit: null, balance: null, payout: null, refund: null }; // frozen as it stands
  if (b.manualSettlement?.at) {
    const refund = Math.min(received, b.manualSettlement.refund);
    out(received - refund, refund);
  } else if (b.status === 'cancelled') {
    // The published rule, on what was received. If the technician or we cancel, all of it goes back.
    const byCustomer = id(b.cancellation?.cancelledBy) === id(b.customer);
    const kept = byCustomer
      ? Math.floor(calculateCancellationFee(received, b.timeSlot?.date || b.scheduledDate || new Date(), b.cancellation.cancelledAt).fee)
      : 0;
    out(kept, received - kept);
  } else if (WORKING.includes(b.status)) {
    left.deposit = Math.max(0, (b.depositAmount || depositOf(b)) - received);
  } else if (DONE.includes(b.status)) {
    left.balance = Math.max(0, totalOf(b) - received);
    if (!left.balance) out(totalOf(b), received - totalOf(b));
  }
  return left;
}

async function insertOnce(Model, doc) {
  try {
    return await Model.create(doc);
  } catch (e) {
    if (e.code !== 11000) throw e;
    return null;
  }
}

/** Call under the booking's lock. Returns the fresh booking, its rows, and what became due just now. */
async function settle(bookingId) {
  const b = await Booking.findById(bookingId).select(FIELDS).lean();
  if (!b || b.paymentProvider !== PROVIDER) return { booking: b, rows: [], created: [] };
  let rows = await ManualPayment.find({ booking: b._id }).sort({ createdAt: 1 }).lean();

  for (const r of rows.filter((x) => x.status === 'confirmed')) {
    await insertOnce(ManualLedgerEntry, {
      booking: b._id, payment: r._id, kind: r.purpose, direction: IN.includes(r.purpose) ? 'in' : 'out',
      amount: r.amount, code: r.code, by: r.decidedBy || r.person, via: r.via, at: r.decidedAt, idempotencyKey: `manual:${r._id}`,
    });
  }

  const created = [];
  if (config.enabled || rows.length) {
    const left = targets(b, rows);
    for (const purpose of [...IN, ...OUT]) {
      const open = rows.find((r) => r.purpose === purpose && r.openKey);
      const amountDue = left[purpose];
      if (amountDue === null || open?.status === 'submitted') continue; // frozen, or staff must decide on it first
      if (open && !amountDue) {
        await ManualPayment.updateOne({ _id: open._id, status: 'due' }, { $set: { status: 'cancelled' }, $unset: { openKey: 1 } });
      } else if (open && open.amountDue !== amountDue) {
        await ManualPayment.updateOne({ _id: open._id, status: 'due' }, { $set: { amountDue } });
      } else if (!open && amountDue) {
        const row = await insertOnce(ManualPayment, {
          booking: b._id, purpose, amountDue, openKey: `${b._id}:${purpose}`,
          person: purpose === 'payout' ? b.technician : b.customer,
        });
        if (row) created.push(row);
      }
    }
    rows = await ManualPayment.find({ booking: b._id }).sort({ createdAt: 1 }).lean();
  }

  // What the rest of the app reads
  const received = sum(rows, IN);
  const set = {};
  if (WORKING.includes(b.status) && !b.depositAmount && config.enabled) set.depositAmount = depositOf(b);
  const depositMet = received > 0 && received >= (b.depositAmount || depositOf(b));
  if (depositMet && b.payment?.status === 'pending') Object.assign(set, { depositPaid: true, 'payment.status': 'processing', 'payment.method': 'mpesa' });
  if (['verified', 'payment_pending'].includes(b.status) && !b.manualSettlement?.at) {
    const next = received >= totalOf(b) ? 'paid' : 'payment_pending';
    if (next !== b.status) set.status = next;
    if (next === 'paid') Object.assign(set, { 'payment.status': 'completed', 'payment.paidAt': new Date() });
  }
  if (Object.keys(set).length) {
    const push = set.status ? { $push: { statusHistory: { status: set.status, changedAt: new Date(), changedBy: b.customer, notes: set.status === 'paid' ? 'Paid in full' : 'Waiting for the balance' } } } : {};
    await Booking.updateOne({ _id: b._id, status: b.status }, { $set: set, ...push });
  }
  return { booking: await Booking.findById(bookingId).select(FIELDS).lean(), rows, created };
}

/** After a booking changes state. Never throws: the next look at the booking repairs it. */
async function onBookingChanged(bookingId) {
  try {
    const { created, booking } = await locked(bookingId, () => settle(bookingId));
    for (const open of created.filter((r) => IN.includes(r.purpose))) {
      await tell(open.person, booking, 'booking_fee_required', open.purpose === 'deposit' ? 'Pay the deposit to confirm' : 'Pay the balance', `${kes(open.amountDue)} is due for booking ${booking.bookingNumber}. Open the booking to see how to pay.`);
    }
  } catch (e) {
    logger.error(`manual payments: booking ${bookingId} not settled: ${e.message}`);
  }
}

async function depositPaid(bookingId) {
  const { booking } = await locked(bookingId, () => settle(bookingId));
  return ['processing', 'completed'].includes(booking?.payment?.status);
}

// ---- telling people ------------------------------------------------------------

async function tell(userId, booking, type, title, body) {
  try {
    await require('../notification.service').createNotification(userId, { type, category: 'payment', title, body, relatedBooking: booking._id, priority: 'high' });
  } catch (_) {
    logger.warn('manual payments: notification not saved');
  }
  try {
    const user = await User.findById(userId).select('firstName email').lean();
    await require('../email.service').sendPaymentStepEmail(user, booking, title, body);
  } catch (_) {
    /* logged by the email service */
  }
}

const audit = (actor, action, target, detail, result = 'ok', code) => AdminAudit.create({ actor, action: `payment.${action}`, target, detail, result, code });

// ---- customer --------------------------------------------------------------------

async function submit(bookingId, customerId, rawCode) {
  if (!config.enabled) throw new ManualPaymentError(503, 'OFF', 'Payments are not open yet. Message us on WhatsApp.');
  const code = cleanCode(rawCode);
  if (!CODE.test(code)) throw new ManualPaymentError(400, 'BAD_CODE', 'An M-Pesa code has 10 letters and numbers, like the start of the M-Pesa message.');
  const { row, booking } = await locked(bookingId, async () => {
    const now = await settle(bookingId);
    const open = now.rows.find((r) => r.openKey && IN.includes(r.purpose) && id(r.person) === id(customerId));
    if (!open) throw new ManualPaymentError(409, 'NOTHING_DUE', 'Nothing is due on this booking now.');
    try {
      const saved = await ManualPayment.findOneAndUpdate({ _id: open._id, status: { $in: ['due', 'submitted'] } }, { $set: { code, status: 'submitted', submittedAt: new Date() } }, { returnDocument: 'after' }).lean();
      return { row: saved, booking: now.booking };
    } catch (e) {
      if (e.code === 11000) throw new ManualPaymentError(409, 'CODE_USED', 'That M-Pesa code has already been used. Check it, or message us.');
      throw e;
    }
  });
  try {
    require('../../config/socket').emitToStaff('payment:submitted', { paymentId: row._id, bookingNumber: booking.bookingNumber });
  } catch (_) {
    /* the queue shows it anyway */
  }
  return row;
}

// ---- staff -----------------------------------------------------------------------

const notAParty = (booking, staffId) => {
  if ([id(booking.customer), id(booking.technician)].includes(id(staffId))) {
    throw new ManualPaymentError(403, 'OWN_BOOKING', 'You are part of this booking. Another person must do this.');
  }
};
async function rowFor(paymentId, purposes) {
  const row = await ManualPayment.findOne({ _id: paymentId, purpose: { $in: purposes } }).select('booking').lean();
  if (!row) throw new ManualPaymentError(404, 'NOT_FOUND', 'No such payment.');
  return row;
}

/** `code` is the one the staff member checked: if the customer changed it meanwhile, this is refused. */
async function confirm(paymentId, { code, amount, acceptDifference }, staffId) {
  const { booking: bookingId } = await rowFor(paymentId, IN);
  const { row, booking } = await locked(bookingId, async () => {
    const b = await Booking.findById(bookingId).select('customer technician').lean();
    notAParty(b, staffId);
    const match = { _id: paymentId, status: 'submitted', code: cleanCode(code) };
    const open = await ManualPayment.findOne(match).lean();
    if (!open) throw new ManualPaymentError(409, 'CHANGED', 'This payment was already decided, or the code changed. Reload the list.');
    if (amount !== open.amountDue && !acceptDifference) {
      const by = kes(Math.abs(amount - open.amountDue));
      throw new ManualPaymentError(409, 'AMOUNT_DIFFERS', amount < open.amountDue ? `That is ${by} less than was due. We will ask the customer for the rest.` : `That is ${by} more than was due. It counts towards the balance, or is refunded.`);
    }
    const saved = await ManualPayment.findOneAndUpdate(match, { $set: { status: 'confirmed', amount, via: 'code', decidedBy: staffId, decidedAt: new Date() }, $unset: { openKey: 1 } }, { returnDocument: 'after' }).lean();
    return { row: saved, booking: (await settle(bookingId)).booking };
  });
  await audit(staffId, 'confirm', row.person, { payment: id(row), amount, due: row.amountDue });
  await tell(row.person, booking, 'payment_received', 'Payment received', `We received ${kes(amount)} for booking ${booking.bookingNumber}.`);
  if (row.purpose === 'deposit' && booking.payment?.status === 'processing' && booking.technician) {
    await tell(booking.technician, booking, 'payment_received', 'Deposit paid', `The customer paid the deposit for booking ${booking.bookingNumber}. You can travel.`);
  }
  return row;
}

/**
 * Safaricom confirmed an STK prompt for this payment (stk.service, after its
 * status query said paid). Does what staff do by hand, with the receipt as the
 * code and the amount we asked for. Never throws on a mismatch: returns
 * { review } so the money is looked at by a person instead.
 */
async function confirmFromStk(paymentId, { receipt, amount, stkId }) {
  const code = cleanCode(receipt);
  if (!CODE.test(code)) return { review: 'receipt_unreadable' };
  const found = await ManualPayment.findOne({ _id: paymentId, purpose: { $in: IN } }).select('booking').lean();
  if (!found) return { review: 'payment_missing' };
  const out = await locked(found.booking, async () => {
    const open = await ManualPayment.findById(paymentId).lean();
    // Open as asked, or the customer also typed this very receipt
    const usable = open && open.amountDue === amount && (open.status === 'due' || (open.status === 'submitted' && open.code === code));
    if (!usable) return { review: open?.status === 'confirmed' ? 'already_confirmed' : 'payment_changed' };
    let saved;
    try {
      saved = await ManualPayment.findOneAndUpdate(
        { _id: paymentId, status: open.status },
        { $set: { status: 'confirmed', code, amount, via: 'stk', stk: stkId, submittedAt: open.submittedAt || new Date(), decidedAt: new Date() }, $unset: { openKey: 1 } },
        { returnDocument: 'after' }
      ).lean();
    } catch (e) {
      if (e.code === 11000) return { review: 'receipt_used' };
      throw e;
    }
    if (!saved) return { review: 'payment_changed' };
    return { row: saved, booking: (await settle(found.booking)).booking };
  });
  if (out.review) return out;
  const { row, booking } = out;
  await audit(undefined, 'stk_confirm', row.person, { payment: id(row), amount, stk: id(stkId) });
  await tell(row.person, booking, 'payment_received', 'Payment received', `We received ${kes(amount)} for booking ${booking.bookingNumber}. M-Pesa code ${code}.`);
  if (row.purpose === 'deposit' && booking.payment?.status === 'processing' && booking.technician) {
    await tell(booking.technician, booking, 'payment_received', 'Deposit paid', `The customer paid the deposit for booking ${booking.bookingNumber}. You can travel.`);
  }
  return { row };
}

/** Under the booking's lock: the open deposit or balance this customer can pay now, or why not. */
async function payable(bookingId, customerId) {
  return locked(bookingId, async () => {
    const now = await settle(bookingId);
    const open = now.rows.find((r) => r.openKey && IN.includes(r.purpose) && id(r.person) === id(customerId));
    if (!open) throw new ManualPaymentError(409, 'NOTHING_DUE', 'Nothing is due on this booking now.');
    if (open.status === 'submitted') throw new ManualPaymentError(409, 'CHECKING', 'You gave us an M-Pesa code for this. We are checking it.');
    return { row: open, booking: now.booking };
  });
}

async function reject(paymentId, { code, reason }, staffId) {
  const { booking: bookingId } = await rowFor(paymentId, IN);
  const checked = cleanCode(code);
  const { row, booking } = await locked(bookingId, async () => {
    const b = await Booking.findById(bookingId).select('customer technician').lean();
    notAParty(b, staffId);
    // The code is freed: a mistyped one may belong to somebody else's payment
    const saved = await ManualPayment.findOneAndUpdate(
      { _id: paymentId, status: 'submitted', code: checked },
      { $set: { status: 'due' }, $unset: { code: 1, submittedAt: 1 }, $push: { refusals: { code: checked, reason, by: staffId, at: new Date() } } },
      { returnDocument: 'after' }
    ).lean();
    if (!saved) throw new ManualPaymentError(409, 'CHANGED', 'This payment was already decided, or the code changed. Reload the list.');
    return { row: saved, booking: (await settle(bookingId)).booking };
  });
  await audit(staffId, 'reject', row.person, { payment: id(row) });
  await tell(row.person, booking, 'payment_failed', 'We could not find your payment', `${reason} Open booking ${booking.bookingNumber} and enter the M-Pesa code again.`);
  return row;
}

async function destination(row) {
  const user = await User.findById(row.person).select('firstName lastName phoneNumber payoutDestination').lean();
  const name = `${user?.firstName || ''} ${user?.lastName || ''}`.trim();
  if (row.purpose === 'refund') return { name, method: 'mpesa', number: user?.phoneNumber };
  const d = user?.payoutDestination;
  if (!d?.method || !d.verifiedAt) return { name, problem: 'NO_DESTINATION' };
  const waits = d.changedAt && Date.now() - new Date(d.changedAt).getTime() < destinationCoolingMs;
  return { name: d.accountName || name, method: d.method, number: d.method === 'bank' ? d.accountNumber : d.phone, bank: d.bankName, ...(waits && { problem: 'DESTINATION_NEW' }) };
}
const DESTINATION_PROBLEM = {
  NO_DESTINATION: 'The technician has not added a payout number yet.',
  DESTINATION_NEW: 'The payout number changed less than 24 hours ago. Wait, and call them on their usual number first.',
};

/** An admin sent the money by hand and records its M-Pesa code. */
async function recordSent(paymentId, { code, amount }, adminId) {
  const sentCode = cleanCode(code);
  if (!CODE.test(sentCode)) throw new ManualPaymentError(400, 'BAD_CODE', 'Enter the 10-character M-Pesa code of the payment you sent.');
  const { booking: bookingId } = await rowFor(paymentId, OUT);
  const { row, booking } = await locked(bookingId, async () => {
    const { booking: b, rows } = await settle(bookingId);
    notAParty(b, adminId);
    if (b.status === 'disputed') throw new ManualPaymentError(409, 'FROZEN', 'This booking has an open problem. Resolve it first.');
    const open = rows.find((r) => id(r) === id(paymentId) && r.status === 'due');
    if (!open) throw new ManualPaymentError(409, 'CHANGED', 'This is no longer owed. Reload the list.');
    if (amount !== open.amountDue) throw new ManualPaymentError(409, 'AMOUNT_DIFFERS', `${kes(open.amountDue)} is owed. Record exactly that amount.`);
    const to = await destination(open);
    if (to.problem) throw new ManualPaymentError(409, to.problem, DESTINATION_PROBLEM[to.problem]);
    try {
      const saved = await ManualPayment.findOneAndUpdate(
        { _id: open._id, status: 'due' },
        { $set: { status: 'confirmed', code: sentCode, amount, decidedBy: adminId, decidedAt: new Date(), sentTo: `${to.method} …${String(to.number).slice(-4)}` }, $unset: { openKey: 1 } },
        { returnDocument: 'after' }
      ).lean();
      return { row: saved, booking: (await settle(bookingId)).booking };
    } catch (e) {
      if (e.code === 11000) throw new ManualPaymentError(409, 'CODE_USED', 'That M-Pesa code is already recorded for another payment.');
      throw e;
    }
  });
  await audit(adminId, 'sent', row.person, { payment: id(row), purpose: row.purpose, amount });
  const refund = row.purpose === 'refund';
  await tell(row.person, booking, refund ? 'refund_processed' : 'payout_processed', refund ? 'Refund sent' : 'You have been paid', `We sent ${kes(amount)} for booking ${booking.bookingNumber}. M-Pesa code ${row.code}.`);
  return row;
}

/** End a dispute: how much of what we hold goes back to the customer. The rest, less our fee, goes to the technician. */
async function resolve(bookingId, { refund, notes }, adminId) {
  const { booking } = await locked(bookingId, async () => {
    const { booking: b, rows } = await settle(bookingId);
    if (!b || b.paymentProvider !== PROVIDER) throw new ManualPaymentError(404, 'NOT_FOUND', 'No such booking.');
    notAParty(b, adminId);
    if (b.status !== 'disputed') throw new ManualPaymentError(409, 'NOT_DISPUTED', 'This booking has no open problem.');
    if (rows.some((r) => r.status === 'submitted')) throw new ManualPaymentError(409, 'DECIDE_FIRST', 'A payment on this booking is waiting to be confirmed. Decide that first.');
    const received = sum(rows, IN);
    const paidOut = sum(rows, ['payout']);
    const refunded = sum(rows, ['refund']);
    if (refund > received || refund < refunded) throw new ManualPaymentError(400, 'BAD_AMOUNT', `Choose between ${kes(refunded)} and ${kes(received)}: that is what we hold.`);
    if (share(received - refund) < paidOut) throw new ManualPaymentError(400, 'ALREADY_PAID', `The technician was already sent ${kes(paidOut)}, so less can be refunded.`);
    const status = received > 0 && refund < received ? 'paid' : 'refunded';
    await Booking.updateOne({ _id: b._id, status: 'disputed' }, {
      $set: { status, manualSettlement: { refund, by: adminId, at: new Date() }, 'dispute.status': 'resolved', 'dispute.resolvedBy': adminId, 'dispute.resolvedAt': new Date(), 'dispute.resolution': notes },
      $push: { statusHistory: { status, changedBy: adminId, changedAt: new Date(), notes } },
    });
    return settle(bookingId);
  });
  await audit(adminId, 'resolve', booking.customer, { booking: id(booking), refund });
  for (const p of [booking.customer, booking.technician].filter(Boolean)) {
    await tell(p, booking, 'system_update', 'Your problem report is closed', `Booking ${booking.bookingNumber}: ${notes}`);
  }
  return booking;
}

// ---- reading -----------------------------------------------------------------------

/** For the booking page. The number to pay is shown only to the customer, only when something is due. */
async function view(bookingId, role) {
  const { booking: b, rows } = await locked(bookingId, () => settle(bookingId));
  const staff = role === 'staff';
  const mine = (r) => staff || (role === 'customer' ? r.purpose !== 'payout' : r.purpose === 'payout');
  const due = rows.find((r) => r.openKey && IN.includes(r.purpose));
  const received = sum(rows, IN);
  return {
    enabled: config.enabled,
    status: b.status,
    bookingNumber: b.bookingNumber,
    total: totalOf(b),
    deposit: b.depositAmount || depositOf(b),
    received,
    depositPaid: ['processing', 'completed'].includes(b.payment?.status),
    technicianGets: role === 'customer' ? undefined : share(totalOf(b)),
    due: due && { purpose: due.purpose, amount: due.amountDue, checking: due.status === 'submitted', code: role === 'technician' ? undefined : due.code, refused: due.refusals?.at(-1)?.reason },
    payTo: config.enabled && role === 'customer' && due ? { type: config.payType, number: config.payNumber, name: config.payName } : null,
    moved: rows.filter((r) => r.status === 'confirmed' && mine(r)).map((r) => ({ _id: r._id, purpose: r.purpose, amount: r.amount, code: r.code, at: r.decidedAt })),
    owed: rows.filter((r) => r.status === 'due' && OUT.includes(r.purpose) && mine(r)).map((r) => ({ _id: r._id, purpose: r.purpose, amount: r.amountDue })),
  };
}

const PEOPLE = [
  { path: 'booking', select: 'bookingNumber status serviceType serviceCategory pricing.totalAmount' },
  { path: 'person', select: 'firstName lastName phoneNumber' },
];

async function queue() {
  const [confirmRows, sendRows, disputes] = await Promise.all([
    ManualPayment.find({ status: 'submitted' }).sort({ submittedAt: 1 }).limit(200).populate(PEOPLE).lean(),
    ManualPayment.find({ status: 'due', purpose: { $in: OUT } }).sort({ createdAt: 1 }).limit(200).populate(PEOPLE).lean(),
    Booking.find({ paymentProvider: PROVIDER, status: 'disputed' }).select('bookingNumber dispute.reason dispute.raisedAt').sort({ 'dispute.raisedAt': 1 }).limit(100).lean(),
  ]);
  const base = (r) => ({ _id: r._id, purpose: r.purpose, amountDue: r.amountDue, booking: { _id: r.booking?._id, number: r.booking?.bookingNumber, total: r.booking?.pricing?.totalAmount }, person: { name: `${r.person?.firstName || ''} ${r.person?.lastName || ''}`.trim(), phoneNumber: r.person?.phoneNumber } });
  const held = await ManualLedgerEntry.aggregate([
    { $match: { booking: { $in: disputes.map((d) => d._id) } } },
    { $group: { _id: '$booking', held: { $sum: { $cond: [{ $eq: ['$direction', 'in'] }, '$amount', { $multiply: ['$amount', -1] }] } } } },
  ]);
  const heldBy = Object.fromEntries(held.map((h) => [id(h), h.held]));
  return {
    confirm: confirmRows.map((r) => ({ ...base(r), code: r.code, submittedAt: r.submittedAt, tries: r.refusals?.length || 0 })),
    send: await Promise.all(sendRows.map(async (r) => ({ ...base(r), frozen: r.booking?.status === 'disputed', to: await destination({ ...r, person: r.person?._id }) }))),
    disputes: disputes.map((d) => ({ _id: d._id, number: d.bookingNumber, reason: d.dispute?.reason, since: d.dispute?.raisedAt, held: heldBy[id(d)] || 0 })),
  };
}

/** One day in Nairobi, to compare line by line with the M-Pesa statement. */
async function daily(date) {
  const from = new Date(`${date}T00:00:00+03:00`);
  const to = new Date(from.getTime() + 24 * 60 * 60 * 1000);
  const [entries, before, owed] = await Promise.all([
    ManualLedgerEntry.find({ at: { $gte: from, $lt: to } }).sort({ at: 1 }).populate('booking', 'bookingNumber').populate('by', 'firstName lastName').lean(),
    ManualLedgerEntry.aggregate([{ $match: { at: { $lt: to } } }, { $group: { _id: '$direction', total: { $sum: '$amount' } } }]),
    ManualPayment.aggregate([{ $match: { status: 'due', purpose: { $in: OUT } } }, { $group: { _id: '$purpose', total: { $sum: '$amountDue' }, count: { $sum: 1 } } }]),
  ]);
  const line = (e) => ({ _id: e._id, kind: e.kind, amount: e.amount, code: e.code, at: e.at, via: e.via, booking: e.booking?.bookingNumber, by: e.via === 'stk' ? 'M-Pesa prompt' : e.by ? `${e.by.firstName} ${e.by.lastName}` : null });
  const total = (d) => before.find((x) => x._id === d)?.total || 0;
  const add = (list) => list.reduce((t, e) => t + e.amount, 0);
  const moneyIn = entries.filter((e) => e.direction === 'in').map(line);
  const moneyOut = entries.filter((e) => e.direction === 'out').map(line);
  const owe = (p) => owed.find((x) => x._id === p) || { total: 0, count: 0 };
  return {
    date,
    in: moneyIn, out: moneyOut, totalIn: add(moneyIn), totalOut: add(moneyOut),
    leftAtEndOfDay: total('in') - total('out'), // everything received and not sent on, our fees included
    owedNow: { payouts: owe('payout').total, refunds: owe('refund').total, count: owe('payout').count + owe('refund').count },
  };
}

module.exports = { PROVIDER, ManualPaymentError, onBookingChanged, depositPaid, submit, confirm, confirmFromStk, payable, reject, recordSent, resolve, view, queue, daily };
