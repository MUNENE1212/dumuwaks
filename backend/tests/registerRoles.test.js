/**
 * Public sign-up must never hand out a staff role. Until 2026-12-21 the
 * validator on POST /auth/register accepted `role: "support"`, so anyone could
 * register themselves into the support desk (customer bookings, the WhatsApp
 * inbox, escrow refunds). Staff accounts come from scripts/provision-staff.js.
 */

const express = require('express');
const request = require('supertest');
const dbHandler = require('./utils/dbHandler');

jest.mock('../src/config/redis', () => ({
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn().mockResolvedValue('OK'),
  del: jest.fn().mockResolvedValue(0),
}));
jest.mock('../src/services/email.service', () => ({
  sendVerificationEmail: jest.fn(),
  sendEmail: jest.fn(),
  sendPasswordResetEmail: jest.fn(),
}));

const User = require('../src/models/User');

const EMAIL = 'signup-role@example.com';
const body = (role) => ({
  firstName: 'Wanjiru',
  lastName: 'Kamau',
  email: EMAIL,
  phoneNumber: '+254712000099',
  password: 'SecurePass123!',
  ...(role !== undefined && { role }),
});

describe('roles on public sign-up', () => {
  let app;
  let ip = 0;
  const signUp = (role) =>
    request(app).post('/api/v1/auth/register').set('X-Forwarded-For', `10.9.0.${++ip}`).send(body(role));

  beforeAll(async () => {
    await dbHandler.connect();
    app = express();
    app.set('trust proxy', true); // each request is its own client IP
    app.use(express.json());
    app.use('/api/v1/auth', require('../src/routes/auth.routes'));
  });
  afterAll(async () => dbHandler.closeDatabase());
  beforeEach(async () => {
    await User.collection.deleteMany({});
  });

  it.each([['support'], ['admin'], ['employee'], [['support']], [['customer', 'support']]])(
    'refuses %j and creates nothing',
    async (role) => {
      const res = await signUp(role);
      expect(res.status).toBe(400);
      expect(res.body.token).toBeUndefined();
      expect(await User.countDocuments({})).toBe(0);
    }
  );

  it.each([[undefined, 'customer'], ['customer', 'customer'], ['technician', 'technician'], ['corporate', 'corporate']])(
    'accepts %j as %s',
    async (role, stored) => {
      const res = await signUp(role);
      expect(res.status).toBe(201);
      expect((await User.findOne({ email: EMAIL }).lean()).role).toBe(stored);
    }
  );
});
