/** M-Pesa by hand: from deposit to payout, and every way it must refuse. */
process.env.MANUAL_MPESA_ENABLED = 'true';
process.env.MPESA_PAY_TYPE = 'till';
process.env.MPESA_PAY_NUMBER = '000000';
process.env.MPESA_PAY_NAME = 'TEST TILL';

const sent = [];
jest.mock('../src/services/email.service', () => ({ sendPaymentStepEmail: async (u, b, title) => { sent.push([u.email, title]); }, getMailState: () => 'ok' })); // eslint-disable-line
const express = require('express');
const request = require('supertest');
const db = require('./utils/dbHandler');
const Booking = require('../src/models/Booking');
const User = require('../src/models/User');
const ManualPayment = require('../src/models/ManualPayment');
const Ledger = require('../src/models/ManualLedgerEntry');
const JobLock = require('../src/models/JobLock');
const config = require('../src/config/manualPayments');

const URL = '/api/v1/manual-payments';
let app;
let customer;
let fundi;
let support;
let admin;
const as = (u) => ({ Authorization: `Bearer ${db.generateTestToken(u._id)}` });
const get = (path, who) => request(app).get(`${URL}${path}`).set(as(who));
const post = (path, who, body) => request(app).post(`${URL}${path}`).set(as(who)).send(body);
const status = (b, step, who = fundi, body = {}) => request(app).post(`/api/v1/bookings/${b._id}/${step}`).set(as(who)).send(body);
const today = () => new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
let n = 0;
const code = () => `TA${String((n += 1)).padStart(8, '0')}`;

/** An accepted booking of KES 10,000: deposit 2,000, balance 8,000, technician gets 9,130. */
const job = async (over = {}) => {
  const b = await db.createTestBooking(customer._id, fundi._id, { bookingNumber: `T${(n += 1)}`, pricing: { totalAmount: 10000 }, status: 'assigned', ...over });
  b.status = 'accepted';
  await b.save();
  return b;
};
const open = (b, purpose) => ManualPayment.findOne({ booking: b._id, purpose, openKey: { $type: 'string' } });
const pay = async (b, purpose, { amount, by = support } = {}) => {
  const c = code();
  const claim = await post(`/bookings/${b._id}/code`, customer, { code: c });
  if (claim.status !== 200) return claim;
  const row = await ManualPayment.findOne({ code: c });
  expect(row.purpose).toBe(purpose);
  return post(`/${row._id}/confirm`, by, { code: c, amount: amount ?? row.amountDue, ...(amount !== undefined && { acceptDifference: true }) });
};
const verified = async (b) => {
  await Booking.updateOne({ _id: b._id }, { $set: { status: 'completed' } });
  const doc = await Booking.findById(b._id);
  doc.status = 'verified';
  await doc.save();
};
const fresh = (b) => Booking.findById(b._id);

beforeAll(async () => {
  await db.connect();
  await Promise.all([ManualPayment, Ledger, JobLock].map((m) => m.createIndexes()));
  app = express();
  app.use(express.json());
  app.use(URL, require('../src/routes/manualPayments.routes'));
  app.use('/api/v1/bookings', require('../src/routes/booking.routes'));
});
beforeEach(async () => {
  config.enabled = true;
  sent.length = 0;
  await User.collection.deleteMany({});
  customer = await db.createTestUser({ email: 'customer@example.com' });
  fundi = await db.createTestUser({ role: 'technician', email: 'fundi@example.com' });
  support = await db.createTestUser({ role: 'support', email: 'support@example.com' });
  admin = await db.createTestAdmin();
  await User.updateOne({ _id: admin._id }, { $set: { twoFactorEnabled: true } });
  await Promise.all([ManualPayment.deleteMany({}), Ledger.collection.deleteMany({}), Booking.deleteMany({})]);
  await User.updateOne({ _id: fundi._id }, { $set: { payoutDestination: { method: 'mpesa', phone: '254712345678', verifiedAt: new Date(0), changedAt: new Date(0) } } });
});
afterAll(() => db.closeDatabase());

it('a whole job: deposit, travel, balance, payout, and a daily close that adds up', async () => {
  const b = await job();
  expect((await fresh(b)).paymentProvider).toBe('manual_mpesa');
  const page = (await get(`/bookings/${b._id}`, customer)).body.data;
  expect(page).toMatchObject({ total: 10000, deposit: 2000, received: 0, due: { purpose: 'deposit', amount: 2000 }, payTo: { type: 'till', number: '000000', name: 'TEST TILL' } });

  expect((await status(b, 'status/en-route')).status).toBe(402);
  const c = code();
  await post(`/bookings/${b._id}/code`, customer, { code: ` ${c.toLowerCase()} ` });
  expect((await status(b, 'status/en-route')).status).toBe(402); // a code is a claim, not a payment
  const waiting = (await get('/queue', support)).body.data.confirm;
  expect(waiting).toEqual([expect.objectContaining({ code: c, amountDue: 2000 })]);
  expect((await post(`/${waiting[0]._id}/confirm`, support, { code: c, amount: 2000 })).status).toBe(200);
  expect((await status(b, 'status/en-route')).status).toBe(200);

  await verified(b);
  expect((await fresh(b)).status).toBe('payment_pending');
  expect((await get('/queue', admin)).body.data.send).toEqual([]); // nothing owed before the balance
  expect((await pay(b, 'balance')).status).toBe(200);
  expect(await fresh(b)).toMatchObject({ status: 'paid', payment: { status: 'completed' } });

  const [owed] = (await get('/queue', admin)).body.data.send;
  expect(owed).toMatchObject({ purpose: 'payout', amountDue: 9130, to: { number: '254712345678' } });
  expect((await post(`/${owed._id}/sent`, admin, { code: code(), amount: 9130 })).status).toBe(200);
  const day = (await get(`/daily?date=${today()}`, support)).body.data;
  expect(day).toMatchObject({ totalIn: 10000, totalOut: 9130, leftAtEndOfDay: 870, owedNow: { payouts: 0, refunds: 0 } });
  expect(day.in).toHaveLength(2);
  expect(sent.map((s) => s[1])).toEqual(expect.arrayContaining(['Pay the deposit to confirm', 'Deposit paid', 'Pay the balance', 'You have been paid']));
});

it('one code pays once, across bookings, even at the same moment', async () => {
  const [a, b] = [await job(), await job()];
  const c = code();
  const out = await Promise.all([a, b].map((x) => post(`/bookings/${x._id}/code`, customer, { code: c })));
  expect(out.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(out.find((r) => r.status === 409).body.code).toBe('CODE_USED');
});

it('two staff confirming at once: one wins, one ledger line', async () => {
  const b = await job();
  const c = code();
  await post(`/bookings/${b._id}/code`, customer, { code: c });
  const row = await open(b, 'deposit');
  const out = await Promise.all([support, admin].map((w) => post(`/${row._id}/confirm`, w, { code: c, amount: 2000 })));
  expect(out.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await Ledger.countDocuments({ booking: b._id })).toBe(1);
});

it('a wrong amount is shown first; short asks for the rest, extra is returned', async () => {
  const b = await job();
  const c = code();
  await post(`/bookings/${b._id}/code`, customer, { code: c });
  const row = await open(b, 'deposit');
  expect((await post(`/${row._id}/confirm`, support, { code: c, amount: 1500 })).body.code).toBe('AMOUNT_DIFFERS');
  await post(`/${row._id}/confirm`, support, { code: c, amount: 1500, acceptDifference: true });
  expect((await open(b, 'deposit')).amountDue).toBe(500);
  expect((await status(b, 'status/en-route')).status).toBe(402);
  await pay(b, 'deposit');
  await verified(b);
  await pay(b, 'balance', { amount: 8300 });
  expect((await open(b, 'refund')).amountDue).toBe(300);
  expect((await open(b, 'payout')).amountDue).toBe(9130);
});

it('a refused code is freed, the customer reads why, and a changed code cannot be confirmed by mistake', async () => {
  const b = await job();
  const [first, second] = [code(), code()];
  await post(`/bookings/${b._id}/code`, customer, { code: first });
  const row = await open(b, 'deposit');
  await post(`/bookings/${b._id}/code`, customer, { code: second });
  expect((await post(`/${row._id}/confirm`, support, { code: first, amount: 2000 })).body.code).toBe('CHANGED');
  await post(`/${row._id}/reject`, support, { code: second, reason: 'This code is not on our statement.' });
  expect((await get(`/bookings/${b._id}`, customer)).body.data.due).toMatchObject({ checking: false, refused: 'This code is not on our statement.' });
  expect(await ManualPayment.exists({ code: second })).toBeNull();
});

it('who may do what', async () => {
  const b = await job();
  const stranger = await db.createTestUser({ email: `s${(n += 1)}@example.com`, phoneNumber: `07230000${n}` });
  expect((await get(`/bookings/${b._id}`, stranger)).status).toBe(404);
  expect((await post(`/bookings/${b._id}/code`, fundi, { code: code() })).status).toBe(403);
  const theirs = (await get(`/bookings/${b._id}`, fundi)).body.data;
  expect(theirs).toMatchObject({ payTo: null, technicianGets: 9130 });
  for (const path of ['/queue', `/daily?date=${today()}`]) expect((await get(path, customer)).status).toBe(403);
  const c = code();
  await post(`/bookings/${b._id}/code`, customer, { code: c });
  const row = await open(b, 'deposit');
  expect((await post(`/${row._id}/confirm`, fundi, { code: c, amount: 2000 })).status).toBe(403);
  await post(`/${row._id}/confirm`, support, { code: c, amount: 2000 });
  await verified(b);
  await pay(b, 'balance');
  const owed = await open(b, 'payout');
  expect((await post(`/${owed._id}/sent`, support, { code: code(), amount: 9130 })).status).toBe(403);
  await User.updateOne({ _id: admin._id }, { $set: { twoFactorEnabled: false } });
  expect((await post(`/${owed._id}/sent`, admin, { code: code(), amount: 9130 })).body.code).toBe('TWO_FACTOR_REQUIRED');
  await User.updateOne({ _id: admin._id }, { $set: { twoFactorEnabled: true } });
});

it('staff cannot decide on a booking they are part of', async () => {
  const b = await job();
  const c = code();
  await post(`/bookings/${b._id}/code`, customer, { code: c });
  await Booking.updateOne({ _id: b._id }, { $set: { technician: support._id } });
  const row = await open(b, 'deposit');
  expect((await post(`/${row._id}/confirm`, support, { code: c, amount: 2000 })).body.code).toBe('OWN_BOOKING');
});

it('sending refuses a missing or just-changed payout number, a wrong amount and a second time', async () => {
  const b = await job();
  await pay(b, 'deposit');
  await verified(b);
  await pay(b, 'balance');
  const owed = await open(b, 'payout');
  const go = (over) => post(`/${owed._id}/sent`, admin, { code: code(), amount: 9130, ...over });
  await User.updateOne({ _id: fundi._id }, { $set: { 'payoutDestination.changedAt': new Date() } });
  expect((await go()).body.code).toBe('DESTINATION_NEW');
  await User.updateOne({ _id: fundi._id }, { $unset: { payoutDestination: 1 } });
  expect((await go()).body.code).toBe('NO_DESTINATION');
  await User.updateOne({ _id: fundi._id }, { $set: { payoutDestination: { method: 'mpesa', phone: '254712345678', verifiedAt: new Date(0), changedAt: new Date(0) } } });
  expect((await go({ amount: 9131 })).body.code).toBe('AMOUNT_DIFFERS');
  const out = await Promise.all([go(), go()]);
  expect(out.map((r) => r.status).sort()).toEqual([200, 409]);
  expect(await open(b, 'payout')).toBeNull();
});

describe('cancelling after the deposit', () => {
  const HOUR = 3600 * 1000;
  // [hours before the job, refund of the 2,000, technician after our fee]
  it.each([[30, 2000, 0], [12, 1500, 442], [4, 1000, 913], [1, 500, 1369]])('by the customer, %i hours before', async (hours, refund, payout) => {
    const b = await job({ timeSlot: { date: new Date(Date.now() + hours * HOUR), startTime: '09:00', endTime: '11:00' } });
    await pay(b, 'deposit');
    expect((await status(b, 'cancel', customer, { reason: 'x' })).status).toBe(200);
    expect((await open(b, 'refund')).amountDue).toBe(refund);
    expect((await open(b, 'payout'))?.amountDue || 0).toBe(payout);
  });

  it('by the technician: all of it goes back; a code still being checked is not lost', async () => {
    const b = await job({ timeSlot: { date: new Date(Date.now() + HOUR), startTime: '09:00', endTime: '11:00' } });
    const c = code();
    await post(`/bookings/${b._id}/code`, customer, { code: c });
    await status(b, 'cancel', fundi, { reason: 'x' });
    expect(await open(b, 'refund')).toBeNull();
    const row = await open(b, 'deposit');
    await post(`/${row._id}/confirm`, support, { code: c, amount: 2000 });
    expect((await open(b, 'refund')).amountDue).toBe(2000);
    expect(await open(b, 'payout')).toBeNull();
  });
});

it('a dispute freezes the payout until an admin decides', async () => {
  const b = await job();
  await pay(b, 'deposit');
  await verified(b);
  await pay(b, 'balance');
  const owed = await open(b, 'payout');
  expect((await status(b, 'dispute', customer, { reason: 'quality', description: 'It still leaks' })).status).toBe(200);
  expect((await post(`/${owed._id}/sent`, admin, { code: code(), amount: 9130 })).body.code).toBe('FROZEN');
  const q = (await get('/queue', support)).body.data;
  expect(q.disputes).toEqual([expect.objectContaining({ held: 10000 })]);
  expect((await post(`/bookings/${b._id}/resolve`, support, { refund: 4000, notes: 'Half redone' })).status).toBe(403);
  expect((await post(`/bookings/${b._id}/resolve`, admin, { refund: 10001, notes: 'Too much' })).body.code).toBe('BAD_AMOUNT');
  expect((await post(`/bookings/${b._id}/resolve`, admin, { refund: 4000, notes: 'Half redone' })).status).toBe(200);
  expect((await open(b, 'refund')).amountDue).toBe(4000);
  expect((await open(b, 'payout')).amountDue).toBe(5478);
});

it('switched off: no number, no codes, nothing due', async () => {
  config.enabled = false;
  const b = await job();
  expect((await get(`/bookings/${b._id}`, customer)).body.data).toMatchObject({ enabled: false, payTo: null });
  expect((await post(`/bookings/${b._id}/code`, customer, { code: code() })).body.code).toBe('OFF');
  expect(await ManualPayment.countDocuments()).toBe(0);
});

it('switched on without a full number, type or name: the server does not start', () => {
  const good = { ...config, enabled: true };
  expect(() => good.assertSafe.call(good)).not.toThrow();
  for (const [k, v] of [['payNumber', ''], ['payNumber', '12a45'], ['payName', ''], ['payType', 'stk']]) {
    const was = config[k];
    config[k] = v;
    expect(() => config.assertSafe()).toThrow(/MANUAL M-PESA/);
    config[k] = was;
  }
});

it('the ledger cannot be changed or deleted through the model', async () => {
  await expect(Ledger.updateOne({}, { amount: 1 })).rejects.toThrow('append-only');
  await expect(Ledger.deleteMany({})).rejects.toThrow('append-only');
});
