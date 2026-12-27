/**
 * Daraja STK push on our own till: the PIN prompt, Safaricom's answer, and
 * every way money that cannot be tied to a payment goes to a person instead.
 * Safaricom is a fake that records what we sent; everything else is real.
 */
process.env.MANUAL_MPESA_ENABLED = 'true';
process.env.MPESA_PAY_TYPE = 'till';
process.env.MPESA_PAY_NUMBER = '000000';
process.env.MPESA_PAY_NAME = 'TEST TILL';
const SECRET = 'x'.repeat(40);
const DARAJA = {
  DARAJA_STK_ENABLED: 'true',
  DARAJA_ENV: 'sandbox',
  DARAJA_CONSUMER_KEY: 'test-key',
  DARAJA_CONSUMER_SECRET: 'test-secret',
  DARAJA_PASSKEY: 'test-passkey',
  DARAJA_SHORTCODE: '111111',
  DARAJA_TILL: '000000',
  DARAJA_CALLBACK_SECRET: SECRET,
};
Object.assign(process.env, DARAJA);

jest.mock('../src/services/email.service', () => ({ sendPaymentStepEmail: async () => {}, getMailState: () => 'ok' }));
const express = require('express');
const request = require('supertest');
const db = require('./utils/dbHandler');
const Booking = require('../src/models/Booking');
const User = require('../src/models/User');
const ManualPayment = require('../src/models/ManualPayment');
const Ledger = require('../src/models/ManualLedgerEntry');
const StkRequest = require('../src/models/StkRequest');
const AdminAudit = require('../src/models/AdminAudit');
const JobLock = require('../src/models/JobLock');
const manualConfig = require('../src/config/manualPayments');
const daraja = require('../src/config/daraja');
const client = require('../src/services/payments/daraja.client');
const stk = require('../src/services/payments/stk.service');

const URL = '/api/v1/manual-payments';
const MIN = 60 * 1000;
let app;
let customer;
let fundi;
let support;
let calls;
let safaricom; // what the fake answers
let n = 0;
const as = (u) => ({ Authorization: `Bearer ${db.generateTestToken(u._id)}` });
const post = (path, who, body = {}) => request(app).post(`${URL}${path}`).set(as(who)).send(body);
const get = (path, who) => request(app).get(`${URL}${path}`).set(as(who));

const job = async () => {
  const b = await db.createTestBooking(customer._id, fundi._id, { bookingNumber: `DW${(n += 1)}`, pricing: { totalAmount: 10000 }, status: 'assigned' });
  b.status = 'accepted';
  await b.save();
  return b;
};
const callbackBody = (checkout, { code = 0, amount = 2000, receipt = 'TLK1234567' } = {}) => ({
  Body: {
    stkCallback: {
      MerchantRequestID: 'M-1',
      CheckoutRequestID: checkout,
      ResultCode: code,
      ResultDesc: code ? 'Request cancelled by user' : 'The service request is processed successfully.',
      ...(code === 0 && {
        CallbackMetadata: { Item: [{ Name: 'Amount', Value: amount }, { Name: 'MpesaReceiptNumber', Value: receipt }, { Name: 'PhoneNumber', Value: 254712345678 }] },
      }),
    },
  },
});
/** The route checks after answering Safaricom: wait for that to finish. */
const settled = async (id) => {
  for (let i = 0; i < 100; i += 1) {
    const s = await StkRequest.findById(id).lean();
    if (s.status !== 'sent' || (s.checks > 0 && !(await JobLock.exists({ name: `stk:${id}`, lockedUntil: { $gt: new Date() } })))) return s;
    await new Promise((r) => setTimeout(r, 20));
  }
  return StkRequest.findById(id).lean();
};

beforeAll(async () => {
  await db.connect();
  await Promise.all([ManualPayment, Ledger, JobLock, StkRequest].map((m) => m.createIndexes()));
  app = express();
  app.use(express.json());
  app.use('/api/v1/payments/daraja', require('../src/routes/daraja.routes'));
  app.use(URL, require('../src/routes/manualPayments.routes'));
  app.use('/api/v1/bookings', require('../src/routes/booking.routes'));
});
beforeEach(async () => {
  Object.assign(process.env, DARAJA);
  manualConfig.enabled = true;
  calls = [];
  safaricom = { push: 'ok', query: { ResultCode: '0', ResultDesc: 'The service request is processed successfully.' } };
  let k = 0;
  client._setTransport(async ({ method, url, data, headers }) => {
    calls.push({ method, url, data, headers });
    if (url.includes('/oauth/')) return { status: 200, data: { access_token: 'tok', expires_in: '3599' } };
    if (url.includes('/stkpush/')) {
      if (safaricom.push === 'timeout') throw Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' });
      if (safaricom.push === 'refused') return { status: 400, data: { errorMessage: 'Bad Request - Invalid PhoneNumber' } };
      k += 1;
      return { status: 200, data: { ResponseCode: '0', CheckoutRequestID: `ws_CO_${n}_${k}`, MerchantRequestID: `M-${k}`, CustomerMessage: 'Success' } };
    }
    if (url.includes('/stkpushquery/')) {
      if (safaricom.query === 'processing') return { status: 500, data: { errorCode: '500.001.1001', errorMessage: 'The transaction is being processed' } };
      return { status: 200, data: safaricom.query };
    }
    return { status: 404, data: {} };
  });
  await Promise.all([User, ManualPayment, Booking, StkRequest].map((m) => m.deleteMany({})));
  await Promise.all([Ledger, AdminAudit].map((m) => m.collection.deleteMany({})));
  customer = await db.createTestUser({ email: 'customer@example.com', phoneNumber: '0712345678' });
  fundi = await db.createTestUser({ role: 'technician', email: 'fundi@example.com' });
  support = await db.createTestUser({ role: 'support', email: 'support@example.com' });
});
afterAll(async () => {
  client._setTransport(null);
  await db.closeDatabase();
});

describe('switched off unless everything is right', () => {
  it('says why, without any value, and refuses prompts', async () => {
    delete process.env.DARAJA_STK_ENABLED;
    expect(daraja.on()).toBe(false);
    expect(daraja.describe()).toMatch(/off \(DARAJA_STK_ENABLED/);
    process.env.DARAJA_STK_ENABLED = 'true';
    delete process.env.DARAJA_PASSKEY;
    expect(daraja.problem()).toBe('settings missing: DARAJA_PASSKEY');
    process.env.DARAJA_PASSKEY = 'test-passkey';
    process.env.DARAJA_TILL = '999999';
    expect(daraja.problem()).toMatch(/must be the same number/);
    process.env.DARAJA_TILL = '000000';
    process.env.DARAJA_CALLBACK_SECRET = 'short';
    expect(daraja.problem()).toMatch(/32\+/);
    process.env.DARAJA_CALLBACK_SECRET = SECRET;
    manualConfig.enabled = false;
    expect(daraja.problem()).toMatch(/manual M-Pesa is off/);
    manualConfig.enabled = true;
    process.env.NODE_ENV = 'production';
    expect(daraja.problem()).toMatch(/sandbox keys on the live site/);
    process.env.NODE_ENV = 'test';
    expect(daraja.on()).toBe(true);
    for (const v of ['test-key', 'test-secret', 'test-passkey', SECRET]) expect(daraja.describe()).not.toContain(v);

    delete process.env.DARAJA_STK_ENABLED;
    const b = await job();
    const res = await post(`/bookings/${b._id}/stk`, customer);
    expect(res.status).toBe(503);
    expect(calls).toHaveLength(0);
    expect((await get(`/bookings/${b._id}`, customer)).body.data.stk).toEqual({ available: false });
  });

  it('the callback answers 404 to a wrong secret, and when off', async () => {
    expect((await request(app).post(`/api/v1/payments/daraja/stk/${'y'.repeat(40)}`).send(callbackBody('ws_CO_x'))).status).toBe(404);
    delete process.env.DARAJA_STK_ENABLED;
    expect((await request(app).post(`/api/v1/payments/daraja/stk/${SECRET}`).send(callbackBody('ws_CO_x'))).status).toBe(404);
  });
});

describe('a prompt that is paid', () => {
  it('sends the right request, confirms with the receipt, and the technician can travel', async () => {
    const b = await job();
    expect((await get(`/bookings/${b._id}`, customer)).body.data.stk).toEqual({ available: true });
    const res = await post(`/bookings/${b._id}/stk`, customer);
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/enter your M-Pesa PIN/);
    const push = calls.find((c) => c.url.includes('/stkpush/v1/processrequest'));
    expect(new (require('url').URL)(push.url).host).toBe('sandbox.safaricom.co.ke');
    expect(push.data).toMatchObject({
      BusinessShortCode: '111111', TransactionType: 'CustomerBuyGoodsOnline', Amount: 2000, PartyA: '254712345678', PartyB: '000000',
      PhoneNumber: '254712345678', AccountReference: b.bookingNumber, TransactionDesc: 'Deposit',
      CallBackURL: `https://dumuwaks.co.ke/api/v1/payments/daraja/stk/${SECRET}`,
    });
    expect(Buffer.from(push.data.Password, 'base64').toString()).toBe(`111111test-passkey${push.data.Timestamp}`);
    const saved = await StkRequest.findOne({ booking: b._id }).lean();
    expect(saved).toMatchObject({ status: 'sent', amount: 2000, purpose: 'deposit', phoneEnd: '678' });
    expect(JSON.stringify(saved)).not.toContain('254712345678');

    // A second tap while the prompt is live sends nothing
    expect((await post(`/bookings/${b._id}/stk`, customer)).body.code).toBe('PROMPT_SENT');

    const cb = await request(app).post(`/api/v1/payments/daraja/stk/${SECRET}`).send(callbackBody(saved.checkoutRequestId));
    expect(cb.body).toEqual({ ResultCode: 0, ResultDesc: 'Accepted' });
    expect((await settled(saved._id)).status).toBe('paid');
    expect(calls.some((c) => c.url.includes('/stkpushquery/'))).toBe(true); // the query decided, not the callback

    const row = await ManualPayment.findOne({ booking: b._id, purpose: 'deposit' }).lean();
    expect(row).toMatchObject({ status: 'confirmed', code: 'TLK1234567', amount: 2000, via: 'stk' });
    const ledger = await Ledger.find({ booking: b._id }).lean();
    expect(ledger).toEqual([expect.objectContaining({ kind: 'deposit', amount: 2000, code: 'TLK1234567', via: 'stk' })]);
    expect((await Booking.findById(b._id)).payment.status).toBe('processing');
    expect((await request(app).post(`/api/v1/bookings/${b._id}/status/en-route`).set(as(fundi)).send({})).status).not.toBe(402);
    expect(await AdminAudit.countDocuments({ action: 'payment.stk_confirm' })).toBe(1);

    // Safaricom repeats itself; the poller asks again: still one payment
    await request(app).post(`/api/v1/payments/daraja/stk/${SECRET}`).send(callbackBody(saved.checkoutRequestId));
    await stk.check(saved._id);
    expect(await Ledger.countDocuments({ booking: b._id })).toBe(1);
  });

  it('the customer typed this very receipt too: still one payment', async () => {
    const b = await job();
    await post(`/bookings/${b._id}/stk`, customer);
    await post(`/bookings/${b._id}/code`, customer, { code: 'TLK1234567' });
    const s = await StkRequest.findOne({ booking: b._id }).lean();
    await request(app).post(`/api/v1/payments/daraja/stk/${SECRET}`).send(callbackBody(s.checkoutRequestId));
    expect((await settled(s._id)).status).toBe('paid');
    expect(await ManualPayment.countDocuments({ booking: b._id, status: 'confirmed' })).toBe(1);
  });
});

describe('a prompt that is not paid', () => {
  it('cancelled on the phone: nothing moves, the customer is told why and may try again', async () => {
    const b = await job();
    await post(`/bookings/${b._id}/stk`, customer);
    const s = await StkRequest.findOne({ booking: b._id }).lean();
    safaricom.query = { ResultCode: '1032', ResultDesc: 'Request cancelled by user' };
    await request(app).post(`/api/v1/payments/daraja/stk/${SECRET}`).send(callbackBody(s.checkoutRequestId, { code: 1032 }));
    expect((await settled(s._id)).status).toBe('failed');
    expect(await ManualPayment.countDocuments({ booking: b._id, status: 'confirmed' })).toBe(0);
    expect((await get(`/bookings/${b._id}`, customer)).body.data.stk.last).toMatchObject({ status: 'failed', why: 'You cancelled the M-Pesa request.' });
    expect((await post(`/bookings/${b._id}/stk`, customer)).status).toBe(200);
  });

  it('a callback that claims payment is not believed when the query says otherwise', async () => {
    const b = await job();
    await post(`/bookings/${b._id}/stk`, customer);
    const s = await StkRequest.findOne({ booking: b._id }).lean();
    safaricom.query = { ResultCode: '1037', ResultDesc: 'DS timeout user cannot be reached' };
    await request(app).post(`/api/v1/payments/daraja/stk/${SECRET}`).send(callbackBody(s.checkoutRequestId));
    const after = await settled(s._id);
    expect(after).toMatchObject({ status: 'review', reviewReason: 'failed_with_receipt' }); // a receipt and a "failed": a person looks
    expect(await ManualPayment.countDocuments({ booking: b._id, status: 'confirmed' })).toBe(0);
  });

  it('Daraja refuses the push: no prompt went out, the customer may try again', async () => {
    const b = await job();
    safaricom.push = 'refused';
    const res = await post(`/bookings/${b._id}/stk`, customer);
    expect(res.status).toBe(502);
    expect((await StkRequest.findOne({ booking: b._id })).status).toBe('failed');
    safaricom.push = 'ok';
    expect((await post(`/bookings/${b._id}/stk`, customer)).status).toBe(200);
  });

  it('refuses a number that is not Safaricom-shaped, and a booking with nothing due', async () => {
    const b = await job();
    expect((await post(`/bookings/${b._id}/stk`, customer, { phone: '020 123 4567' })).body.code).toBe('BAD_PHONE');
    expect((await post(`/bookings/${b._id}/stk`, fundi)).status).toBe(403);
  });
});

describe('money that cannot be tied to a payment goes to a person', () => {
  it('push with no answer: never re-sent, after 10 minutes staff review it and close it with a note', async () => {
    const b = await job();
    safaricom.push = 'timeout';
    expect((await post(`/bookings/${b._id}/stk`, customer)).status).toBe(504);
    safaricom.push = 'ok';
    expect((await post(`/bookings/${b._id}/stk`, customer)).body.code).toBe('PROMPT_SENT');
    expect(calls.filter((c) => c.url.includes('/stkpush/v1/'))).toHaveLength(1);

    await stk.poll(new Date(Date.now() + 11 * MIN));
    const list = (await get('/stk-review', support)).body.data;
    expect(list).toEqual([expect.objectContaining({ booking: expect.objectContaining({ number: b.bookingNumber }), amount: 2000, phoneEnd: '678', reason: expect.stringMatching(/may have reached the phone/) })]);
    expect((await get('/stk-review', customer)).status).toBe(403);
    expect((await post(`/stk/${list[0]._id}/close`, support, { note: 'Not on the statement; nothing moved.' })).status).toBe(200);
    expect((await get('/stk-review', support)).body.data).toEqual([]);
    expect(await AdminAudit.countDocuments({ action: 'payment.stk_close', actor: support._id })).toBe(1);
    expect((await post(`/bookings/${b._id}/stk`, customer)).status).toBe(200);
  });

  it('paid, but the customer gave a different code meanwhile', async () => {
    const b = await job();
    await post(`/bookings/${b._id}/stk`, customer);
    await post(`/bookings/${b._id}/code`, customer, { code: 'TOTHER1234' });
    const s = await StkRequest.findOne({ booking: b._id }).lean();
    await request(app).post(`/api/v1/payments/daraja/stk/${SECRET}`).send(callbackBody(s.checkoutRequestId));
    const after = await settled(s._id);
    expect(after).toMatchObject({ status: 'review', reviewReason: 'payment_changed', receipt: 'TLK1234567' });
    expect((await ManualPayment.findOne({ booking: b._id, purpose: 'deposit' })).status).toBe('submitted'); // left for staff
  });

  it('paid a different amount than asked', async () => {
    const b = await job();
    await post(`/bookings/${b._id}/stk`, customer);
    const s = await StkRequest.findOne({ booking: b._id }).lean();
    await request(app).post(`/api/v1/payments/daraja/stk/${SECRET}`).send(callbackBody(s.checkoutRequestId, { amount: 1 }));
    expect((await settled(s._id)).reviewReason).toBe('amount_differs');
  });

  it('paid with no callback: waits for the code, then asks a person', async () => {
    const b = await job();
    await post(`/bookings/${b._id}/stk`, customer);
    const s = await StkRequest.findOne({ booking: b._id }).lean();
    await stk.check(s._id, new Date(Date.now() + 2 * MIN));
    expect((await StkRequest.findById(s._id)).status).toBe('sent');
    await stk.check(s._id, new Date(Date.now() + 11 * MIN));
    expect((await StkRequest.findById(s._id)).reviewReason).toBe('paid_no_receipt');
  });

  it('Safaricom still deciding after 15 minutes', async () => {
    const b = await job();
    await post(`/bookings/${b._id}/stk`, customer);
    const s = await StkRequest.findOne({ booking: b._id }).lean();
    safaricom.query = 'processing';
    await stk.check(s._id, new Date(Date.now() + 5 * MIN));
    expect((await StkRequest.findById(s._id)).status).toBe('sent');
    await stk.check(s._id, new Date(Date.now() + 16 * MIN));
    expect((await StkRequest.findById(s._id)).reviewReason).toBe('no_answer');
  });
});
