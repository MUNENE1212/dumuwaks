/**
 * Password reset and email verification, end to end through the real routes.
 *
 * Measured 2026-12-07: the controller wrote resetPasswordToken /
 * resetPasswordExpire, fields the User schema does not have, so Mongoose
 * dropped them and no reset link could ever work, even through the API.
 * These tests pin the flows the B workstream specifies.
 */

const express = require('express');
const request = require('supertest');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const dbHandler = require('./utils/dbHandler');

jest.mock('../src/config/redis', () => ({
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn().mockResolvedValue('OK'),
  expire: jest.fn().mockResolvedValue(1),
  del: jest.fn().mockResolvedValue(0),
}));

jest.mock('../src/services/email.service', () => ({
  sendVerificationEmail: jest.fn(),
  sendPasswordResetEmail: jest.fn(),
  sendPasswordChangedEmail: jest.fn(),
  sendWelcomeEmail: jest.fn(),
  sendEmail: jest.fn(),
}));

const emailService = require('../src/services/email.service');
const User = require('../src/models/User');

const buildApp = () => {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api/v1/auth', require('../src/routes/auth.routes'));
  return app;
};

let seq = 0;
const ip = () => `10.1.${Math.floor(++seq / 250)}.${seq % 250}`;
// Made up per run, so no password literal sits in the repo.
const testPassword = () => `Aa1!${crypto.randomBytes(8).toString('hex')}`;
const PASSWORD = testPassword();
const NEW_PASSWORD = testPassword();

const makeUser = async (over = {}) =>
  User.create({
    firstName: 'Achieng',
    lastName: 'Otieno',
    email: `user${++seq}@example.com`,
    phoneNumber: `+2547${String(10000000 + seq).slice(-8)}`,
    password: PASSWORD,
    role: 'technician',
    ...over,
  });

/** The token the email service was handed on its last call. */
const lastToken = (fn) => fn.mock.calls[fn.mock.calls.length - 1][1];

describe('password reset and verification', () => {
  let app;
  const env = { ...process.env };
  const logs = () => console.warn.mock.calls.flat().join('\n');

  beforeAll(async () => {
    await dbHandler.connect();
    app = buildApp();
  });
  afterAll(async () => dbHandler.closeDatabase());

  beforeEach(() => {
    for (const fn of Object.values(emailService)) fn.mockResolvedValue({ success: true });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(async () => {
    process.env = { ...env };
    console.error.mockRestore();
    console.warn.mockRestore();
    await dbHandler.clearDatabase();
  });

  const forgot = (email) => request(app).post('/api/v1/auth/forgot-password').set('X-Forwarded-For', ip()).send({ email });
  const reset = (token, password = NEW_PASSWORD) =>
    request(app).post(`/api/v1/auth/reset-password/${token}`).set('X-Forwarded-For', ip()).send({ password });
  const login = (email, password) => request(app).post('/api/v1/auth/login').set('X-Forwarded-For', ip()).send({ email, password });

  describe('forgot-password', () => {
    it('answers the same for an account and for no account, and says which only in the log', async () => {
      const user = await makeUser();
      const a = await forgot(user.email);
      const b = await forgot('nobody@example.com');
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      expect(a.body).toEqual(b.body);
      expect(logs()).toMatch(/\[auth\] forgot-password: SENT/);
      expect(logs()).toMatch(/\[auth\] forgot-password: NO_ACCOUNT/);
      expect(logs()).not.toContain('@example.com');
    });

    it('answers the same when the email cannot be sent', async () => {
      emailService.sendPasswordResetEmail.mockRejectedValue(Object.assign(new Error('x'), { mailState: 'auth_failed' }));
      const user = await makeUser();
      const res = await forgot(user.email);
      expect(res.status).toBe(200);
      expect(res.body.message).toMatch(/If an account exists/);
      expect(logs()).toMatch(/MAIL_AUTH_FAILED/);
    });

    it('stores the token hashed with a 1 hour expiry', async () => {
      const user = await makeUser();
      const before = Date.now();
      await forgot(user.email);
      const token = lastToken(emailService.sendPasswordResetEmail);
      const stored = await User.findById(user._id).select('+passwordResetToken +passwordResetExpires').lean();
      expect(stored.passwordResetToken).not.toBe(token); // only a digest is stored
      expect(stored.passwordResetToken).toMatch(/^[a-f0-9]{64}$/);
      expect(stored.passwordResetToken).not.toBe(token);
      const ttl = new Date(stored.passwordResetExpires).getTime() - before;
      expect(ttl).toBeGreaterThan(59 * 60 * 1000);
      expect(ttl).toBeLessThanOrEqual(61 * 60 * 1000);
    });

    it('sends nothing to a suspended account', async () => {
      const user = await makeUser({ status: 'suspended' });
      const res = await forgot(user.email);
      expect(res.status).toBe(200);
      expect(emailService.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it('has a limiter: the fourth request for one address in an hour is refused', async () => {
      const user = await makeUser();
      for (let i = 0; i < 3; i++) expect((await forgot(user.email.toUpperCase())).status).toBe(200);
      expect((await forgot(user.email)).status).toBe(429);
    });
  });

  describe('reset-password', () => {
    const tokenFor = async (user) => {
      await forgot(user.email);
      return lastToken(emailService.sendPasswordResetEmail);
    };

    it('resets, sends "password changed", returns no session token, and the new password works', async () => {
      const user = await makeUser();
      const token = await tokenFor(user);
      const res = await reset(token);
      expect(res.status).toBe(200);
      expect(res.body.code).toBe('PASSWORD_RESET');
      expect(res.body.token).toBeUndefined();
      expect(emailService.sendPasswordChangedEmail).toHaveBeenCalledTimes(1);
      expect((await login(user.email, PASSWORD)).status).toBe(401);
      expect((await login(user.email, NEW_PASSWORD)).status).toBe(200);
    });

    it('is single use', async () => {
      const user = await makeUser();
      const token = await tokenFor(user);
      expect((await reset(token)).status).toBe(200);
      const again = await reset(token, 'Another789!');
      expect(again.status).toBe(400);
      expect(again.body.code).toBe('TOKEN_INVALID');
    });

    it('refuses an expired token with its own code', async () => {
      const user = await makeUser();
      const token = await tokenFor(user);
      await User.updateOne({ _id: user._id }, { $set: { passwordResetExpires: new Date(Date.now() - 1000) } });
      const res = await reset(token);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('TOKEN_EXPIRED');
      expect(logs()).toMatch(/reset-password: TOKEN_EXPIRED/);
    });

    it('logs out every existing session', async () => {
      const user = await makeUser();
      const old = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
      // Issued a few seconds before the reset.
      const oldIat = jwt.sign({ id: user._id, iat: Math.floor(Date.now() / 1000) - 5 }, process.env.JWT_SECRET);
      expect((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${old}`)).status).toBe(200);
      await reset(await tokenFor(user));
      expect((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${oldIat}`)).status).toBe(401);
      const fresh = (await login(user.email, NEW_PASSWORD)).body.token;
      expect((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${fresh}`)).status).toBe(200);
    });

    it('marks the email verified: the link reached the inbox', async () => {
      const user = await makeUser();
      await reset(await tokenFor(user));
      expect((await User.findById(user._id)).isEmailVerified).toBe(true);
    });

    it('applies the same password rules as Register', async () => {
      const user = await makeUser();
      const res = await reset(await tokenFor(user), 'weakpass');
      expect(res.status).toBe(400);
    });
  });

  describe('verify-email', () => {
    const register = async () => {
      const n = ++seq;
      const res = await request(app).post('/api/v1/auth/register').set('X-Forwarded-For', ip()).send({
        firstName: 'Kip', lastName: 'Rono', email: `reg${n}@example.com`, phoneNumber: `+2547${String(20000000 + n).slice(-8)}`,
        password: PASSWORD, role: 'technician',
      });
      expect(res.status).toBe(201);
      return { email: `reg${n}@example.com`, token: lastToken(emailService.sendVerificationEmail), session: res.body.token };
    };
    const verify = (t) => request(app).get(`/api/v1/auth/verify-email/${t}`).set('X-Forwarded-For', ip());

    it('records when the link was sent at registration', async () => {
      const { email } = await register();
      expect((await User.findOne({ email })).emailVerificationSentAt).toBeInstanceOf(Date);
    });

    it('verifies, sends the welcome, and a second tap says already verified', async () => {
      const { email, token } = await register();
      const first = await verify(token);
      expect(first.status).toBe(200);
      expect(first.body.code).toBe('VERIFIED');
      expect((await User.findOne({ email })).isEmailVerified).toBe(true);
      expect(emailService.sendWelcomeEmail).toHaveBeenCalledTimes(1);
      const second = await verify(token);
      expect(second.status).toBe(200);
      expect(second.body.code).toBe('ALREADY_VERIFIED');
      expect(emailService.sendWelcomeEmail).toHaveBeenCalledTimes(1);
    });

    it('has a 24 hour expiry and says EXPIRED after it', async () => {
      const { email, token } = await register();
      const u = await User.findOne({ email });
      const ttl = u.emailVerificationExpires.getTime() - Date.now();
      expect(ttl).toBeGreaterThan(23.9 * 3600 * 1000);
      await User.updateOne({ email }, { $set: { emailVerificationExpires: new Date(Date.now() - 1) } });
      const res = await verify(token);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('TOKEN_EXPIRED');
    });

    it('says INVALID for a token nobody issued', async () => {
      const res = await verify('f'.repeat(64));
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('TOKEN_INVALID');
    });
  });

  describe('resend-verification-email', () => {
    const resend = (email, session) => {
      const r = request(app).post('/api/v1/auth/resend-verification-email').set('X-Forwarded-For', ip());
      if (session) r.set('Authorization', `Bearer ${session}`);
      return r.send({ email });
    };

    it('never says whether an account exists or is verified', async () => {
      const unverified = await makeUser();
      const verified = await makeUser({ isEmailVerified: true });
      const answers = await Promise.all([resend(unverified.email), resend(verified.email), resend('ghost@example.com')]);
      for (const a of answers) expect(a.status).toBe(200);
      expect(answers[0].body).toEqual(answers[1].body);
      expect(answers[1].body).toEqual(answers[2].body);
      expect(answers[0].body.sent).toBeUndefined();
      expect(emailService.sendVerificationEmail).toHaveBeenCalledTimes(1);
    });

    it('answers 200 even when the mail server is down', async () => {
      emailService.sendVerificationEmail.mockRejectedValue(Object.assign(new Error('x'), { mailState: 'unreachable' }));
      const user = await makeUser();
      const res = await resend(user.email);
      expect(res.status).toBe(200);
      expect(logs()).toMatch(/resend-verification: MAIL_UNREACHABLE/);
    });

    it('tells a logged-in person whether their own email went out', async () => {
      const user = await makeUser();
      const session = jwt.sign({ id: user._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
      expect((await resend(user.email, session)).body.sent).toBe(true);
      emailService.sendVerificationEmail.mockRejectedValue(Object.assign(new Error('x'), { mailState: 'auth_failed' }));
      expect((await resend(user.email, session)).body.sent).toBe(false);
    });

    it('has its own limiter, so resends do not use up password resets', async () => {
      const user = await makeUser();
      for (let i = 0; i < 3; i++) expect((await resend(user.email)).status).toBe(200);
      expect((await resend(user.email)).status).toBe(429);
      expect((await forgot(user.email)).status).toBe(200);
    });
  });
});
