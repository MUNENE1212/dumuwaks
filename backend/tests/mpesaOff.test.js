/**
 * DumuWaks has no Daraja Till/Paybill and no registered callback. With no
 * MPESA_* setting the legacy direct M-Pesa endpoints answer 503 before
 * touching anything, and its callback routes refuse every call.
 */
const DARAJA = ['MPESA_CONSUMER_KEY', 'MPESA_CONSUMER_SECRET', 'MPESA_PASSKEY', 'MPESA_SHORTCODE', 'MPESA_CALLBACK_URL', 'MPESA_CALLBACK_SECRET'];
DARAJA.forEach((n) => delete process.env[n]);

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('./utils/dbHandler');
const Payout = require('../src/models/Payout');

let app;
const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' })}` });
const stk = { Body: { stkCallback: { MerchantRequestID: 'm-1', CheckoutRequestID: 'c-1', ResultCode: 0 } } };

beforeAll(async () => {
  await db.connect();
  app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.use('/api/v1/payments/mpesa', require('../src/routes/mpesa.routes'));
  app.use('/api/v1/mpesa/webhooks', require('../src/routes/mpesaWebhook.routes'));
  app.use('/api/v1/payments/payouts', require('../src/routes/payout.routes'));
  app.use('/api/v1/transactions', require('../src/routes/transaction.routes'));
});
afterAll(() => db.closeDatabase());

it('STK push answers 503 and says why', async () => {
  const customer = await db.createTestUser({ role: 'customer' });
  const res = await request(app).post('/api/v1/payments/mpesa/stkpush').set(as(customer))
    .send({ phoneNumber: '0712345678', bookingId: '64b000000000000000000001', amount: 100 });
  expect(res.status).toBe(503);
  expect(res.body).toMatchObject({ success: false, code: 'MPESA_NOT_CONFIGURED' });
});

it('an admin payout answers 503 and leaves no payout half-processed', async () => {
  const admin = await db.createTestUser({ role: 'admin' });
  await require('../src/models/User').updateOne({ _id: admin._id }, { $set: { twoFactorEnabled: true } });
  const before = await Payout.countDocuments({ status: 'processing' });
  const res = await request(app).post('/api/v1/payments/payouts/64b000000000000000000002/process').set(as(admin)).send({});
  expect(res.status).toBe(503);
  expect(await Payout.countDocuments({ status: 'processing' })).toBe(before);
});

it.each([
  '/api/v1/payments/mpesa/callback',
  '/api/v1/payments/mpesa/b2c-callback',
  '/api/v1/payments/mpesa/b2c-timeout',
  '/api/v1/mpesa/webhooks/stk-callback',
  '/api/v1/mpesa/webhooks/confirmation',
  '/api/v1/mpesa/webhooks/timeout',
])('%s refuses a well-formed callback', async (path) => {
  const res = await request(app).post(path).set('X-Forwarded-For', '196.201.214.200').send(stk);
  expect(res.status).toBe(404);
});

it('the generic transaction webhook no longer exists', async () => {
  const res = await request(app).post('/api/v1/transactions/webhook/anything').send({ reference: 'r', status: 'completed' });
  expect(res.status).toBe(404);
});
