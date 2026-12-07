/**
 * The sign-up trap, end to end through the real routes.
 *
 * Measured on production 2026-12-07: the verification email had not been
 * deliverable for weeks (SMTP 535), login refused unverified accounts with
 * 403, re-registering said "already registered", and the register limiter
 * counted those refusals until it answered 429. The last three technicians
 * who signed up could not get in. These tests pin the way out.
 */

const express = require('express');
const request = require('supertest');
const dbHandler = require('./utils/dbHandler');

jest.mock('../src/config/redis', () => ({
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn().mockResolvedValue('OK'),
  del: jest.fn().mockResolvedValue(0),
}));

// The SMTP relay is down, exactly as on production.
jest.mock('../src/services/email.service', () => ({
  sendVerificationEmail: jest.fn(),
  sendEmail: jest.fn(),
  sendPasswordResetEmail: jest.fn(),
}));

const emailService = require('../src/services/email.service');
const User = require('../src/models/User');

const smtpDown = () => {
  const err = new Error('Failed to send email: Invalid login: 535 5.7.8 Authentication failed');
  err.code = 'EAUTH';
  return err;
};

const buildApp = () => {
  const app = express();
  app.set('trust proxy', true); // lets each test be its own client IP
  app.use(express.json());
  app.use('/api/v1/auth', require('../src/routes/auth.routes'));
  return app;
};

let ipSeq = 0;
const nextIp = () => `10.0.0.${++ipSeq}`;

const person = (n = 1) => ({
  firstName: 'Wanjiru',
  lastName: 'Fundi',
  email: `tech${n}@example.com`,
  phoneNumber: `+25471200000${n}`,
  password: 'SecurePass123!',
  role: 'technician',
});

describe('sign-up trap', () => {
  let app;
  const env = { ...process.env };

  beforeAll(async () => {
    await dbHandler.connect();
    app = buildApp();
  });

  afterAll(async () => {
    await dbHandler.closeDatabase();
  });

  beforeEach(() => {
    process.env.ENABLE_EMAIL_VERIFICATION = 'true';
    emailService.sendVerificationEmail.mockRejectedValue(smtpDown());
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(async () => {
    process.env = { ...env };
    console.error.mockRestore();
    console.warn.mockRestore();
    await dbHandler.clearDatabase();
  });

  it('registers, and says the verification email was NOT sent', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', nextIp())
      .send(person(1));

    expect(res.status).toBe(201);
    expect(res.body.verificationEmailSent).toBe(false);
    expect(res.body.user.isEmailVerified).toBe(false);
    expect(res.body.token).toBeTruthy();
  });

  it('says so when the email does go out', async () => {
    emailService.sendVerificationEmail.mockResolvedValue({ success: true });

    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', nextIp())
      .send(person(2));

    expect(res.status).toBe(201);
    expect(res.body.verificationEmailSent).toBe(true);
  });

  it('lets an unverified account log in, even with verification enabled', async () => {
    const ip = nextIp();
    await request(app).post('/api/v1/auth/register').set('X-Forwarded-For', ip).send(person(3));

    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email: 'tech3@example.com', password: 'SecurePass123!' });

    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
    expect(res.body.user.isEmailVerified).toBe(false);
  });

  it('still refuses a suspended account', async () => {
    const ip = nextIp();
    await request(app).post('/api/v1/auth/register').set('X-Forwarded-For', ip).send(person(4));
    await User.updateOne({ email: 'tech4@example.com' }, { status: 'suspended' });

    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email: 'tech4@example.com', password: 'SecurePass123!' });

    expect(res.status).toBe(403);
  });

  it('answers a repeat registration with 409 ALREADY_REGISTERED and one message for email or phone', async () => {
    const ip = nextIp();
    await request(app).post('/api/v1/auth/register').set('X-Forwarded-For', ip).send(person(5));

    const sameEmail = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', ip)
      .send({ ...person(5), phoneNumber: '+254799999999' });
    const samePhone = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', ip)
      .send({ ...person(5), email: 'other@example.com' });

    for (const res of [sameEmail, samePhone]) {
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('ALREADY_REGISTERED');
    }
    expect(sameEmail.body.message).toBe(samePhone.body.message);
  });

  it('does not count refused attempts toward the registration limit', async () => {
    const ip = nextIp();
    await request(app).post('/api/v1/auth/register').set('X-Forwarded-For', ip).send(person(6));

    // The 2026-11-30 visitor: three refusals, then a 429. Now: no 429.
    const tries = [];
    for (let i = 0; i < 4; i++) {
      tries.push(
        await request(app).post('/api/v1/auth/register').set('X-Forwarded-For', ip).send(person(6))
      );
    }
    expect(tries.map((r) => r.status)).toEqual([409, 409, 409, 409]);

    const bad = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', ip)
      .send({ ...person(7), phoneNumber: 'not a phone' });
    expect(bad.status).toBe(400);

    const fixed = await request(app).post('/api/v1/auth/register').set('X-Forwarded-For', ip).send(person(7));
    expect(fixed.status).toBe(201);
  });

  it('still caps accounts created per IP at 3 an hour, with its own message', async () => {
    const ip = nextIp();
    for (let n = 1; n <= 3; n++) {
      const ok = await request(app)
        .post('/api/v1/auth/register')
        .set('X-Forwarded-For', ip)
        .send({ ...person(n), email: `cap${n}@example.com`, phoneNumber: `+25472200000${n}` });
      expect(ok.status).toBe(201);
    }
    const fourth = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', ip)
      .send({ ...person(9), email: 'cap9@example.com', phoneNumber: '+254722000009' });

    expect(fourth.status).toBe(429);
    expect(fourth.body.message).toMatch(/registration/i);
  });

  it('accepts a phone number typed with spaces or dashes, and stores digits', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', nextIp())
      .send({ ...person(8), phoneNumber: '0712 345-678' });

    expect(res.status).toBe(201);
    expect(res.body.user.phoneNumber).toBe('0712345678');
  });

  it('logs why a registration was refused, without values', async () => {
    await request(app)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', nextIp())
      .send({ ...person(8), phoneNumber: '0712-34x-678' });

    const logged = console.warn.mock.calls.flat().join(' ');
    expect(logged).toMatch(/\/api\/v1\/auth\/register refused: phoneNumber/);
    expect(logged).not.toMatch(/0712/);
  });
});
