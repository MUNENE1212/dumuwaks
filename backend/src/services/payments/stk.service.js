/**
 * Daraja STK push for manual M-Pesa payments: the customer taps "Pay with
 * M-Pesa", gets the PIN prompt, and the payment confirms itself. Off unless
 * config/daraja.js says on. docs/PAYMENTS.md, "Daraja STK push".
 *
 * Rules:
 *  - A prompt is recorded BEFORE it is sent. If Daraja does not answer, the
 *    prompt may have reached the phone: it is never re-sent, and after 10
 *    minutes it goes to staff review.
 *  - One live prompt per payment at a time.
 *  - The callback is only a trigger. Safaricom's status query decides paid or
 *    failed; the amount is the one WE asked for (the customer cannot change
 *    it); the receipt comes from the callback.
 *  - Paid but impossible to tie to the payment (it changed, the receipt is
 *    already used, the receipt never came) → review, with a staff alert.
 *    Nothing is guessed. Staff settle it from the statement.
 */
const StkRequest = require('../../models/StkRequest');
const AdminAudit = require('../../models/AdminAudit');
const config = require('../../config/daraja');
const daraja = require('./daraja.client');
const manual = require('./manual.service');
const { toWhatsAppNumber } = require('../../utils/phone');
const { withLock } = require('../../utils/jobLock');
const logger = require('../../utils/logger');

const { ManualPaymentError } = manual;
const MIN = 60 * 1000;
const WAIT_FOR_RECEIPT = 10 * MIN; // paid, callback not in yet
const GIVE_UP = 15 * MIN; // Safaricom still undecided
const UNKNOWN_PUSH = 10 * MIN;

/** Failed results a customer can understand. Others: a general line. */
const WHY = {
  1032: 'You cancelled the M-Pesa request.',
  1037: 'Your phone did not answer the M-Pesa request in time.',
  1: 'There was not enough money in M-Pesa.',
  2001: 'The M-Pesa PIN was wrong.',
  1019: 'The M-Pesa request expired.',
  1001: 'Another M-Pesa payment was in progress on your phone.',
};

const REVIEW_TEXT = {
  push_unknown: 'Daraja did not answer when the prompt was sent. It may have reached the phone.',
  no_answer: 'Safaricom has not said whether it was paid after 15 minutes.',
  paid_no_receipt: 'Safaricom says paid, but its message with the M-Pesa code never came.',
  amount_differs: 'Safaricom reported a different amount from the one asked.',
  failed_with_receipt: 'Safaricom says it failed, but its message carried an M-Pesa code. Check the statement.',
  payment_changed: 'Paid, but the payment changed meanwhile (cancelled, amount changed, or a code was typed).',
  already_confirmed: 'Paid, but this payment was already confirmed another way. The customer may have paid twice.',
  receipt_used: 'Paid, but this M-Pesa code is already recorded on another payment.',
  receipt_unreadable: 'Paid, but the M-Pesa code from Safaricom is not a normal code.',
  payment_missing: 'Paid, but the payment it was for no longer exists.',
};

const alertStaff = (stk) => {
  try {
    require('../../config/socket').emitToStaff('payment:stk_review', { stk: String(stk._id), reason: stk.reviewReason });
  } catch (_) {
    /* the review list shows it anyway */
  }
};

async function toReview(stk, reason, extra = {}) {
  const saved = await StkRequest.findOneAndUpdate(
    { _id: stk._id, status: { $in: ['sending', 'sent'] } },
    { $set: { status: 'review', reviewReason: reason, ...extra }, $unset: { liveKey: 1 } },
    { returnDocument: 'after' }
  ).lean();
  if (saved) {
    await AdminAudit.create({ action: 'payment.stk_review', target: saved.person, detail: { stk: String(saved._id) }, code: reason });
    alertStaff(saved);
    logger.warn(`stk: ${saved._id} to review: ${reason}`);
  }
  return saved;
}

/** 2547XXXXXXXX or 2541XXXXXXXX only: Safaricom numbers. */
function mpesaPhone(raw) {
  const n = toWhatsAppNumber(raw);
  return n && /^254[17]\d{8}$/.test(n) ? n : null;
}

/** The customer asked for a prompt. Returns the request (no phone). */
async function push(bookingId, customer, rawPhone) {
  if (!config.on()) throw new ManualPaymentError(503, 'STK_OFF', 'Paying from your phone is not open yet. Pay to the number shown and enter the code.');
  const phone = mpesaPhone(rawPhone || customer.phoneNumber);
  if (!phone) throw new ManualPaymentError(400, 'BAD_PHONE', 'Enter the Safaricom number that will pay, like 0712 345 678.');

  const recent = await StkRequest.countDocuments({ person: customer._id, createdAt: { $gt: new Date(Date.now() - 10 * MIN) } });
  if (recent >= config.perCustomer()) throw new ManualPaymentError(429, 'TOO_MANY', 'Too many payment requests. Wait 10 minutes, or pay to the number shown and enter the code.');

  const { row, booking } = await manual.payable(bookingId, customer._id);
  let stk;
  try {
    stk = await StkRequest.create({
      booking: booking._id, payment: row._id, purpose: row.purpose, person: customer._id,
      amount: row.amountDue, phoneEnd: phone.slice(-3), liveKey: String(row._id),
    });
  } catch (e) {
    if (e.code === 11000) throw new ManualPaymentError(409, 'PROMPT_SENT', 'We already sent a payment request to your phone. Check your phone, or wait 2 minutes.');
    throw e;
  }

  try {
    const sent = await daraja.stkPush({ phone, amount: row.amountDue, reference: booking.bookingNumber, description: row.purpose === 'deposit' ? 'Deposit' : 'Balance' });
    return StkRequest.findOneAndUpdate({ _id: stk._id, status: 'sending' }, { $set: { status: 'sent', ...sent } }, { returnDocument: 'after' }).lean();
  } catch (e) {
    if (e.kind === 'REFUSED') {
      await StkRequest.updateOne({ _id: stk._id }, { $set: { status: 'failed', resultDesc: e.message }, $unset: { liveKey: 1 } });
      logger.warn(`stk: push refused: ${e.message}`);
      throw new ManualPaymentError(502, 'STK_REFUSED', 'M-Pesa did not accept the request. Try again in a minute, or pay to the number shown and enter the code.');
    }
    // Maybe sent: keep it live (no second prompt) until the poller hands it to staff
    await StkRequest.updateOne({ _id: stk._id }, { $set: { resultDesc: e.message } });
    logger.warn(`stk: push outcome unknown: ${e.message}`);
    throw new ManualPaymentError(504, 'STK_UNKNOWN', 'M-Pesa is slow to answer. If the prompt reaches your phone, you can pay. Do not pay twice: if money left, we will find it.');
  }
}

/** Ask Safaricom and act on the answer. Safe to call any number of times. */
async function check(stkId, now = new Date()) {
  const out = await withLock(`stk:${stkId}`, 60 * 1000, async () => {
    const stk = await StkRequest.findById(stkId).lean();
    if (!stk) return null;
    if (stk.status === 'sending') {
      if (now - stk.createdAt > UNKNOWN_PUSH) return toReview(stk, 'push_unknown');
      return stk;
    }
    if (stk.status !== 'sent') return stk;

    const q = await daraja.stkQuery(stk.checkoutRequestId);
    await StkRequest.updateOne({ _id: stk._id }, { $inc: { checks: 1 }, $set: { lastCheckedAt: now } });

    if (q.state === 'pending') {
      return now - stk.createdAt > GIVE_UP ? toReview(stk, 'no_answer', { resultDesc: q.resultDesc }) : stk;
    }
    if (q.state === 'failed') {
      // A receipt yet "failed": money may have moved. Never ignore it.
      if (stk.callback?.receipt) return toReview(stk, 'failed_with_receipt', { resultCode: q.resultCode, resultDesc: q.resultDesc, receipt: stk.callback.receipt });
      const failed = await StkRequest.findOneAndUpdate(
        { _id: stk._id, status: 'sent' },
        { $set: { status: 'failed', resultCode: q.resultCode, resultDesc: q.resultDesc }, $unset: { liveKey: 1 } },
        { returnDocument: 'after' }
      ).lean();
      return failed;
    }

    // Paid, says Safaricom
    if (stk.callback?.amount !== undefined && stk.callback.amount !== stk.amount) return toReview(stk, 'amount_differs', { resultCode: q.resultCode });
    if (!stk.callback?.receipt) {
      return now - stk.createdAt > WAIT_FOR_RECEIPT ? toReview(stk, 'paid_no_receipt', { resultCode: q.resultCode }) : stk;
    }
    const done = await manual.confirmFromStk(stk.payment, { receipt: stk.callback.receipt, amount: stk.amount, stkId: stk._id });
    if (done.review) return toReview(stk, done.review, { resultCode: q.resultCode, receipt: stk.callback.receipt });
    return StkRequest.findOneAndUpdate(
      { _id: stk._id, status: 'sent' },
      { $set: { status: 'paid', resultCode: q.resultCode, resultDesc: q.resultDesc, receipt: done.row.code }, $unset: { liveKey: 1 } },
      { returnDocument: 'after' }
    ).lean();
  });
  return out.skipped ? null : out.result;
}

/** Safaricom's callback body → what we keep. Returns the request id to check, or null. */
async function callback(body) {
  const cb = body?.Body?.stkCallback;
  if (!cb || typeof cb.CheckoutRequestID !== 'string') return null;
  const items = Object.fromEntries((cb.CallbackMetadata?.Item || []).filter((i) => i && i.Name).map((i) => [i.Name, i.Value]));
  const record = {
    at: new Date(),
    resultCode: String(cb.ResultCode),
    ...(items.Amount !== undefined && { amount: Number(items.Amount) }),
    ...(typeof items.MpesaReceiptNumber === 'string' && { receipt: items.MpesaReceiptNumber.slice(0, 20) }),
  };
  // First callback wins; a repeat changes nothing
  const stk = await StkRequest.findOneAndUpdate(
    { checkoutRequestId: { $eq: cb.CheckoutRequestID }, 'callback.at': { $exists: false } },
    { $set: { callback: record } },
    { returnDocument: 'after' }
  ).lean();
  if (!stk) {
    const known = await StkRequest.exists({ checkoutRequestId: { $eq: cb.CheckoutRequestID } });
    if (!known) logger.warn('stk: callback for an unknown request ignored');
    return known ? String(known._id) : null;
  }
  return String(stk._id);
}

/** Every minute (jobs): prompts to ask about. */
async function poll(now = new Date()) {
  const due = await StkRequest.find({
    $or: [
      { status: 'sent', createdAt: { $lt: new Date(now - 30 * 1000) }, $or: [{ lastCheckedAt: { $exists: false } }, { lastCheckedAt: { $lt: new Date(now - 45 * 1000) } }] },
      { status: 'sending', createdAt: { $lt: new Date(now - UNKNOWN_PUSH) } },
    ],
  }).select('_id').limit(50).lean();
  for (const s of due) {
    try {
      await check(s._id, now);
    } catch (e) {
      logger.warn(`stk: check ${s._id} failed: ${e.message}`);
    }
  }
  return due.length;
}

/** For the booking page: can the customer use a prompt, and how did the last one go. */
async function forBooking(bookingId, role) {
  const available = config.on();
  if (role !== 'customer' && role !== 'staff') return { available };
  const last = await StkRequest.findOne({ booking: bookingId }).sort({ createdAt: -1 }).select('status purpose amount resultCode createdAt').lean();
  if (!last) return { available };
  return {
    available,
    last: {
      status: last.status === 'sending' ? 'sent' : last.status === 'closed' ? 'review' : last.status,
      purpose: last.purpose,
      amount: last.amount,
      at: last.createdAt,
      ...(last.status === 'failed' && { why: WHY[last.resultCode] || 'The M-Pesa request did not go through.' }),
    },
  };
}

/** Staff: prompts that need a person. */
async function reviewList() {
  const rows = await StkRequest.find({ status: 'review' })
    .sort({ updatedAt: 1 })
    .limit(200)
    .populate('booking', 'bookingNumber')
    .populate('person', 'firstName lastName')
    .lean();
  return rows.map((r) => ({
    _id: r._id,
    booking: { _id: r.booking?._id, number: r.booking?.bookingNumber },
    person: `${r.person?.firstName || ''} ${r.person?.lastName || ''}`.trim(),
    purpose: r.purpose,
    amount: r.amount,
    phoneEnd: r.phoneEnd,
    receipt: r.receipt || r.callback?.receipt || null,
    reason: REVIEW_TEXT[r.reviewReason] || r.reviewReason,
    at: r.createdAt,
  }));
}

/** Staff dealt with it from the statement (confirmed by code, refunded, or nothing moved). */
async function close(stkId, note, staffId) {
  const saved = await StkRequest.findOneAndUpdate(
    { _id: stkId, status: 'review' },
    { $set: { status: 'closed', closedBy: staffId, closedAt: new Date(), closeNote: note } },
    { returnDocument: 'after' }
  ).lean();
  if (!saved) throw new ManualPaymentError(409, 'CHANGED', 'This was already closed. Reload the list.');
  await AdminAudit.create({ actor: staffId, action: 'payment.stk_close', target: saved.person, detail: { stk: String(saved._id) }, result: 'ok' });
  return saved;
}

module.exports = { push, check, callback, poll, forBooking, reviewList, close, mpesaPhone, REVIEW_TEXT };
