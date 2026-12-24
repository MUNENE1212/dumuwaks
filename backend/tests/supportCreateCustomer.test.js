/**
 * Support creates a customer's account from a WhatsApp conversation and gives
 * them a temporary password. The controller hashed it and then the User model
 * hashed it again, so that password never worked.
 */
jest.mock('../src/services/email.service', () => ({
  sendVerificationEmail: async () => {},
  sendPasswordChangedEmail: async () => {},
  sendStaffLinkEmail: async () => {},
}));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const AdminAudit = require('../src/models/AdminAudit');

let app;
let agent;
const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' })}` });
const create = (body, who = agent) => request(app).post('/api/v1/support/create-customer').set(as(who)).send(body);
const login = (email, password) => request(app).post('/api/v1/auth/login').send({ email, password });

beforeAll(async () => {
  await db.connect();
  app = express();
  app.use(express.json());
  app.use('/api/v1/support', require('../src/routes/support.routes'));
  app.use('/api/v1/auth', require('../src/routes/auth.routes'));
});
afterAll(() => db.closeDatabase());
beforeEach(async () => {
  await User.collection.deleteMany({});
  await AdminAudit.collection.deleteMany({});
  agent = await db.createTestUser({ role: 'support' });
});

it('the temporary password support is shown signs the customer in', async () => {
  const res = await create({ firstName: 'Akinyi', lastName: 'Otieno', phoneNumber: '0711555001', email: 'Akinyi@Example.com', source: 'whatsapp' });
  expect(res.status).toBe(201);
  expect(res.body.temporaryPassword).toEqual(expect.any(String));
  expect(res.body.customer).toMatchObject({ email: 'akinyi@example.com', role: 'customer' });

  const ok = await login('akinyi@example.com', res.body.temporaryPassword);
  expect(ok.status).toBe(200);
  expect((await login('akinyi@example.com', 'not-the-password')).status).toBe(401);

  // Who made it is on record; the password is not
  const row = await AdminAudit.findOne({ action: 'support.create_customer' }).lean();
  expect(row).toMatchObject({ actor: agent._id, target: expect.anything(), result: 'ok', detail: { source: 'whatsapp' } });
  expect(JSON.stringify(row)).not.toContain(res.body.temporaryPassword);
});

it('a password support chose works too, and is never sent back', async () => {
  const res = await create({ firstName: 'Brian', lastName: 'Mwangi', phoneNumber: '0711555002', email: 'brian@example.com', password: 'Kenya2026!x' });
  expect(res.status).toBe(201);
  expect(res.body.temporaryPassword).toBeUndefined();
  expect((await login('brian@example.com', 'Kenya2026!x')).status).toBe(200);
  const stored = await User.findOne({ email: 'brian@example.com' }).select('+password').lean();
  expect(stored.password).toMatch(/^\$2[aby]\$/);
});

it('says what is missing instead of failing: email required, password at least 8', async () => {
  const noEmail = await create({ firstName: 'C', lastName: 'D', phoneNumber: '0711555003' });
  expect(noEmail.status).toBe(400);
  expect(JSON.stringify(noEmail.body)).toMatch(/email/i);
  const short = await create({ firstName: 'C', lastName: 'D', phoneNumber: '0711555004', email: 'c@example.com', password: 'short' });
  expect(short.status).toBe(400);
  expect(await User.countDocuments({ role: 'customer' })).toBe(0);
});

it('only support and admin may create accounts', async () => {
  const customer = await db.createTestUser({ role: 'customer' });
  expect((await create({ firstName: 'E', lastName: 'F', phoneNumber: '0711555005', email: 'e@example.com' }, customer)).status).toBe(403);
});
