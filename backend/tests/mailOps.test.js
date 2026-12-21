/**
 * Mail operations for staff: the outbound log, resending links, the admin
 * health panel and the DNS verdicts.
 */

jest.mock('nodemailer');
const nodemailer = require('nodemailer');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const dbHandler = require('./utils/dbHandler');
const User = require('../src/models/User');
const EmailLog = require('../src/models/EmailLog');
const { judgeSpf, judgeDkim, judgeDmarc, checkMailDns } = require('../src/services/mail/dnsCheck');

let transport;
let app;
const sign = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
const as = (u) => ({ Authorization: `Bearer ${sign(u)}` });

beforeAll(async () => {
  await dbHandler.connect();
  process.env.SMTP_HOST = 'smtp.test.invalid';
  process.env.SMTP_PORT = '587';
  process.env.SMTP_USER = 'noreply@dumuwaks.co.ke';
  process.env.SMTP_PASS = require('crypto').randomBytes(12).toString('hex'); // never a real login: the transport is mocked
  process.env.EMAIL_FROM = 'noreply@dumuwaks.co.ke';
  process.env.CLIENT_WEB_URL = 'https://dumuwaks.co.ke';
  app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api/v1/mail', require('../src/routes/mail.routes'));
});
afterAll(async () => dbHandler.closeDatabase());

beforeEach(async () => {
  await User.collection.deleteMany({});
  await EmailLog.deleteMany({});
  transport = {
    verify: jest.fn().mockResolvedValue(true),
    sendMail: jest.fn().mockResolvedValue({ messageId: '<m@test>' }),
    close: jest.fn(),
  };
  nodemailer.createTransport.mockReturnValue(transport);
  jest.spyOn(console, 'error').mockImplementation(() => {});
  require('../src/services/email.service')._reset();
});
afterEach(() => console.error.mockRestore());

// Log writes are fire-and-forget; give them a tick to land.
const settle = () => new Promise((r) => setTimeout(r, 50));

describe('who can use what', () => {
  it('customers and technicians get 403 on every mail route', async () => {
    const tech = await dbHandler.createTestTechnician();
    for (const [method, path] of [['get', '/log'], ['post', '/resend'], ['get', '/health'], ['post', '/test']]) {
      const res = await request(app)[method](`/api/v1/mail${path}`).set(as(tech)).send({});
      expect(res.status).toBe(403);
    }
  });

  it('customer care reads the log and resends, but not health or test', async () => {
    const cc = await dbHandler.createTestUser({ role: 'support' });
    expect((await request(app).get('/api/v1/mail/log').set(as(cc))).status).toBe(200);
    expect((await request(app).get('/api/v1/mail/health').set(as(cc))).status).toBe(403);
    expect((await request(app).post('/api/v1/mail/test').set(as(cc))).status).toBe(403);
  });

  it('needs a login', async () => {
    expect((await request(app).get('/api/v1/mail/log')).status).toBe(401);
  });
});

describe('the outbound log', () => {
  it('records sends and failures with kind, user and class, never the link', async () => {
    const svc = require('../src/services/email.service');
    const user = await dbHandler.createTestUser();
    await svc.sendPasswordResetEmail(user, 'secret-token-123');
    transport.sendMail.mockRejectedValueOnce(Object.assign(new Error('535 nope'), { code: 'EAUTH', responseCode: 535 }));
    await expect(svc.sendVerificationEmail(user, 'other-token-456')).rejects.toThrow();
    await settle();

    // Logging is fire-and-forget, so the two inserts can land in either order:
    // sort by kind, not by time.
    const rows = (await EmailLog.find().lean()).sort((a, b) => a.kind.localeCompare(b.kind));
    expect(rows.map((r) => [r.kind, r.status, r.failure || null])).toEqual([
      ['password_reset', 'sent', null],
      ['verification', 'failed', 'auth_failed'],
    ]);
    expect(rows.every((r) => String(r.user) === String(user._id))).toBe(true);
    expect(rows[1].errorCode).toBe('EAUTH 535');
    expect(JSON.stringify(rows)).not.toMatch(/secret-token-123|other-token-456/);
  });

  it('searches by the start of the address and filters by status', async () => {
    const cc = await dbHandler.createTestUser({ role: 'support' });
    await EmailLog.create([
      { kind: 'verification', to: 'amina@example.com', status: 'sent' },
      { kind: 'verification', to: 'baraka@example.com', status: 'failed', failure: 'auth_failed' },
    ]);
    const res = await request(app).get('/api/v1/mail/log?q=AMINA@').set(as(cc));
    expect(res.body.data.map((r) => r.to)).toEqual(['amina@example.com']);
    const failed = await request(app).get('/api/v1/mail/log?status=failed').set(as(cc));
    expect(failed.body.total).toBe(1);
    // a regex in q is treated as text
    expect((await request(app).get('/api/v1/mail/log?q=.*').set(as(cc))).body.total).toBe(0);
  });
});

describe('resending links', () => {
  it('customer care resends a verification link to an unverified customer, and it is logged as theirs', async () => {
    const cc = await dbHandler.createTestUser({ role: 'support' });
    const customer = await dbHandler.createTestUser({ isEmailVerified: false });
    const res = await request(app).post('/api/v1/mail/resend').set(as(cc)).send({ userId: customer._id, kind: 'verification' });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/token|https?:\/\//i);
    await settle();
    const row = await EmailLog.findOne({ kind: 'verification' }).lean();
    expect(String(row.by)).toBe(String(cc._id));
    expect(transport.sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: customer.email }));
  });

  it('refuses a verification link for an address already verified', async () => {
    const cc = await dbHandler.createTestUser({ role: 'support' });
    const customer = await dbHandler.createTestUser({ isEmailVerified: true });
    const res = await request(app).post('/api/v1/mail/resend').set(as(cc)).send({ userId: customer._id, kind: 'verification' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ALREADY_VERIFIED');
  });

  it('sends a reset link and sets a fresh token on the account', async () => {
    const cc = await dbHandler.createTestUser({ role: 'support' });
    const tech = await dbHandler.createTestTechnician();
    const res = await request(app).post('/api/v1/mail/resend').set(as(cc)).send({ userId: tech._id, kind: 'password_reset' });
    expect(res.status).toBe(200);
    const after = await User.findById(tech._id).select('+passwordResetToken +passwordResetExpires').lean();
    expect(after.passwordResetToken).toMatch(/^[a-f0-9]{64}$/);
    expect(new Date(after.passwordResetExpires).getTime()).toBeGreaterThan(Date.now());
  });

  it('customer care cannot send links to staff accounts; admin can', async () => {
    const cc = await dbHandler.createTestUser({ role: 'support' });
    const admin = await dbHandler.createTestAdmin();
    const otherCc = await dbHandler.createTestUser({ role: 'support' });
    const byCc = await request(app).post('/api/v1/mail/resend').set(as(cc)).send({ userId: otherCc._id, kind: 'password_reset' });
    expect(byCc.status).toBe(403);
    const byAdmin = await request(app).post('/api/v1/mail/resend').set(as(admin)).send({ userId: otherCc._id, kind: 'password_reset' });
    expect(byAdmin.status).toBe(200);
  });

  it('refuses accounts that are not active', async () => {
    const cc = await dbHandler.createTestUser({ role: 'support' });
    const gone = await dbHandler.createTestUser({ status: 'suspended' });
    const res = await request(app).post('/api/v1/mail/resend').set(as(cc)).send({ userId: gone._id, kind: 'password_reset' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('NOT_ACTIVE');
  });

  it('stops at 3 staff sends of one kind to one account per hour', async () => {
    const cc = await dbHandler.createTestUser({ role: 'support' });
    const customer = await dbHandler.createTestUser();
    for (let i = 0; i < 3; i++) {
      expect((await request(app).post('/api/v1/mail/resend').set(as(cc)).send({ userId: customer._id, kind: 'password_reset' })).status).toBe(200);
      await settle();
    }
    const fourth = await request(app).post('/api/v1/mail/resend').set(as(cc)).send({ userId: customer._id, kind: 'password_reset' });
    expect(fourth.status).toBe(429);
    expect(fourth.body.code).toBe('TOO_MANY');
  });

  it('says plainly when the mail server refuses, and logs it', async () => {
    const cc = await dbHandler.createTestUser({ role: 'support' });
    const customer = await dbHandler.createTestUser();
    transport.sendMail.mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }));
    const res = await request(app).post('/api/v1/mail/resend').set(as(cc)).send({ userId: customer._id, kind: 'password_reset' });
    expect(res.status).toBe(502);
    expect(res.body).toMatchObject({ code: 'MAIL_FAILED', mailState: 'unreachable' });
    await settle();
    expect(await EmailLog.countDocuments({ status: 'failed', failure: 'unreachable' })).toBe(1);
  });

  it('validates the body', async () => {
    const cc = await dbHandler.createTestUser({ role: 'support' });
    const res = await request(app).post('/api/v1/mail/resend').set(as(cc)).send({ userId: 'nope', kind: 'anything' });
    expect(res.status).toBe(400);
  });
});

describe('admin health and test', () => {
  it('reports state, transport (no password), 24 h counts and DNS', async () => {
    const admin = await dbHandler.createTestAdmin();
    await EmailLog.create([
      { kind: 'verification', to: 'a@example.com', status: 'sent' },
      { kind: 'verification', to: 'b@example.com', status: 'failed', failure: 'auth_failed' },
    ]);
    const res = await request(app).get('/api/v1/mail/health').set(as(admin));
    expect(res.status).toBe(200);
    expect(res.body.data.transport).toMatchObject({ host: 'smtp.test.invalid', port: 587, from: 'noreply@dumuwaks.co.ke' });
    expect(res.body.data.last24h).toEqual({ sent: 1, failed: 1, failures: { auth_failed: 1 } });
    expect(res.body.data).toHaveProperty('dns');
    expect(JSON.stringify(res.body)).not.toContain('not-a-real-password');
  });

  it('sends a test only to the admin’s own address', async () => {
    const admin = await dbHandler.createTestAdmin();
    const res = await request(app).post('/api/v1/mail/test').set(as(admin)).send({ to: 'someone-else@example.com' });
    expect(res.status).toBe(200);
    expect(transport.sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: admin.email }));
    await settle();
    expect(await EmailLog.countDocuments({ kind: 'test', to: admin.email })).toBe(1);
  });

  it('an admin without 2FA cannot reach the panel', async () => {
    const admin = await dbHandler.createTestAdmin({ twoFactorEnabled: false });
    const res = await request(app).get('/api/v1/mail/health').set(as(admin));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('TWO_FACTOR_REQUIRED');
  });
});

describe('DNS verdicts', () => {
  it('SPF', () => {
    expect(judgeSpf([], '69.164.244.165').verdict).toBe('missing');
    expect(judgeSpf(['v=spf1 mx ip4:69.164.244.165 -all'], '69.164.244.165').verdict).toBe('ok');
    expect(judgeSpf(['v=spf1 include:spf.brevo.com -all'], '69.164.244.165').verdict).toBe('wrong');
    expect(judgeSpf(['v=spf1 mx -all', 'v=spf1 a -all'], '1.2.3.4').verdict).toBe('wrong');
  });
  it('DKIM', () => {
    expect(judgeDkim([]).verdict).toBe('missing');
    expect(judgeDkim(['v=DKIM1; k=rsa; p=']).verdict).toBe('wrong');
    expect(judgeDkim(['v=DKIM1; k=rsa; p=MIIBIjANBgkq']).verdict).toBe('ok');
  });
  it('DMARC', () => {
    expect(judgeDmarc([]).verdict).toBe('missing');
    expect(judgeDmarc(['v=DMARC1; p=none; rua=mailto:dmarc@dumuwaks.co.ke'])).toMatchObject({ verdict: 'ok', policy: 'none' });
    expect(judgeDmarc(['v=DMARC1; rua=mailto:x@y']).verdict).toBe('wrong');
  });
  it('reads all four records through the given resolver', async () => {
    const answers = {
      'dumuwaks.co.ke': [['v=spf1 mx -all']],
      'mail._domainkey.dumuwaks.co.ke': [['v=DKIM1; p=', 'MIIBIjANBgkq']],
      '_dmarc.dumuwaks.co.ke': [['v=DMARC1; p=quarantine']],
    };
    const resolver = {
      resolveTxt: async (n) => {
        if (answers[n]) return answers[n];
        throw Object.assign(new Error('nf'), { code: 'ENOTFOUND' });
      },
      resolveMx: async () => [{ priority: 0, exchange: 'dumuwaks.co.ke' }],
    };
    const r = await checkMailDns({ domain: 'dumuwaks.co.ke', resolver });
    expect([r.spf.verdict, r.dkim.verdict, r.dmarc.verdict, r.mx.verdict]).toEqual(['ok', 'ok', 'ok', 'ok']);
    const down = await checkMailDns({
      domain: 'dumuwaks.co.ke',
      resolver: { resolveTxt: async () => { throw Object.assign(new Error('t'), { code: 'ETIMEOUT' }); }, resolveMx: async () => [] },
    });
    expect(down.spf).toEqual({ verdict: 'error', reason: 'ETIMEOUT' });
  });
});
