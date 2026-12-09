/**
 * Mailbox and alias admin. The root helper is replaced by a fake runner that
 * records exactly what would have reached it (argv and stdin); the helper
 * itself is tested against real Postfix and Dovecot in scripts/mail/test/.
 */

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const speakeasy = require('speakeasy');
const dbHandler = require('./utils/dbHandler');
const User = require('../src/models/User');
const MailAdminAudit = require('../src/models/MailAdminAudit');
const mailctl = require('../src/services/mail/mailctl');

let app;
let calls;
let reply;
const sign = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
const as = (u) => ({ Authorization: `Bearer ${sign(u)}` });

const LIST = {
  ok: true,
  domain: 'dumuwaks.co.ke',
  mailboxes: [
    { address: 'admin@dumuwaks.co.ke', disabled: false, canLogin: true, canSend: true, appAccount: false, canResetPassword: true, canDisable: false },
    { address: 'support@dumuwaks.co.ke', disabled: false, canLogin: true, canSend: true, appAccount: true, canResetPassword: false, canDisable: false },
  ],
  aliases: [{ address: 'hello@dumuwaks.co.ke', targets: ['support@dumuwaks.co.ke'], keepsCopy: false, protected: false }],
};

beforeAll(async () => {
  await dbHandler.connect();
  app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api/v1/mail', require('../src/routes/mail.routes'));
});
afterAll(async () => {
  mailctl._setRunner(null);
  await dbHandler.closeDatabase();
});

beforeEach(async () => {
  await User.collection.deleteMany({});
  await MailAdminAudit.deleteMany({});
  calls = [];
  reply = (argv) => {
    if (argv[0] === 'list') return { code: 0, stdout: JSON.stringify(LIST) };
    if (argv[0] === 'queue') return { code: 0, stdout: JSON.stringify({ ok: true, domain: 'dumuwaks.co.ke', queued: 2, deferred: 1 }) };
    const address = `${argv[1]}@dumuwaks.co.ke`;
    const targets = argv[0] === 'add-alias' ? argv[2].split(',').map((t) => `${t}@dumuwaks.co.ke`) : undefined;
    return { code: 0, stdout: JSON.stringify({ ok: true, done: argv[0], address, ...(targets ? { targets } : {}) }) };
  };
  mailctl._setRunner(async (argv, stdin) => {
    calls.push({ argv, stdin });
    return { stderr: '', ...reply(argv) };
  });
});

// An admin with a real TOTP secret, and the current code for it.
const adminWith2fa = async () => {
  const admin = await dbHandler.createTestAdmin();
  const secret = speakeasy.generateSecret({ length: 20 }).base32;
  await User.updateOne({ _id: admin._id }, { $set: { twoFactorSecret: secret, twoFactorEnabled: true } });
  return { admin, code: () => speakeasy.totp({ secret, encoding: 'base32' }) };
};

describe('who can manage mailboxes', () => {
  it('only admins; customer care and customers get 403 and nothing reaches the helper', async () => {
    const cc = await dbHandler.createTestUser({ role: 'support' });
    const customer = await dbHandler.createTestUser();
    for (const u of [cc, customer]) {
      expect((await request(app).get('/api/v1/mail/mailboxes').set(as(u))).status).toBe(403);
      expect((await request(app).post('/api/v1/mail/mailboxes').set(as(u)).send({ local: 'x', totp: '123456' })).status).toBe(403);
    }
    expect(calls).toHaveLength(0);
  });

  it('an admin without 2FA set up is refused', async () => {
    const admin = await dbHandler.createTestAdmin({ twoFactorEnabled: false });
    const res = await request(app).get('/api/v1/mail/mailboxes').set(as(admin));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('TWO_FACTOR_REQUIRED');
  });
});

describe('listing', () => {
  it('returns mailboxes, aliases, the queue and the settings for a mail app', async () => {
    const { admin } = await adminWith2fa();
    const res = await request(app).get('/api/v1/mail/mailboxes').set(as(admin));
    expect(res.status).toBe(200);
    expect(res.body.data.mailboxes).toHaveLength(2);
    expect(res.body.data.aliases[0].address).toBe('hello@dumuwaks.co.ke');
    expect(res.body.data.queue).toEqual({ queued: 2, deferred: 1 });
    expect(res.body.data.clientSettings.incoming).toEqual({ protocol: 'IMAP', host: 'mail.ementech.co.ke', port: 993, security: 'SSL/TLS' });
    expect(res.body.data.ok).toBeUndefined();
  });

  it('says plainly when the helper is not on the server', async () => {
    const { admin } = await adminWith2fa();
    mailctl._setRunner(null); // the real runner; /usr/local/sbin/dw-mailctl does not exist here
    const res = await request(app).get('/api/v1/mail/mailboxes').set(as(admin));
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('NOT_INSTALLED');
  });

  it('reports a missing sudo rule as such', async () => {
    const { admin } = await adminWith2fa();
    mailctl._setRunner(async () => ({ code: 1, stdout: '', stderr: 'sudo: a password is required' }));
    const res = await request(app).get('/api/v1/mail/mailboxes').set(as(admin));
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('NOT_PERMITTED');
  });
});

describe('changes need the current authenticator code', () => {
  it('a wrong code changes nothing, is audited, and is 403 (a 401 would sign the admin out)', async () => {
    const { admin } = await adminWith2fa();
    const res = await request(app).post('/api/v1/mail/mailboxes').set(as(admin)).send({ local: 'wanjiku', totp: '000000' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('BAD_TOTP');
    expect(calls).toHaveLength(0);
    const audit = await MailAdminAudit.find().lean();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ verb: 'add-mailbox', target: 'wanjiku', result: 'refused', code: 'BAD_TOTP' });
  });

  it('a missing or malformed code is a validation error', async () => {
    const { admin } = await adminWith2fa();
    for (const totp of [undefined, '12345', 'abcdef']) {
      expect((await request(app).post('/api/v1/mail/mailboxes').set(as(admin)).send({ local: 'wanjiku', totp })).status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });
});

describe('adding a mailbox and resetting a password', () => {
  it('generates the password, sends it to the helper on stdin only, returns it once, stores it nowhere', async () => {
    const { admin, code } = await adminWith2fa();
    const res = await request(app).post('/api/v1/mail/mailboxes').set(as(admin)).send({ local: 'Wanjiku', totp: code() });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const { password } = res.body.data;
    expect(password).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(res.body.data).toMatchObject({ address: 'wanjiku@dumuwaks.co.ke', shownOnce: true });
    expect(res.body.data.clientSettings.outgoing.port).toBe(587);

    expect(calls).toHaveLength(1);
    expect(calls[0].argv).toEqual(['add-mailbox', 'wanjiku', '--actor', String(admin._id)]);
    expect(calls[0].stdin).toBe(`${password}\n`);
    expect(calls[0].argv.join(' ')).not.toContain(password);

    const audit = await MailAdminAudit.find().lean();
    expect(audit[0]).toMatchObject({ verb: 'add-mailbox', target: 'wanjiku', result: 'ok' });
    expect(JSON.stringify(audit)).not.toContain(password);
  });

  it('each reset gives a different password', async () => {
    const { admin, code } = await adminWith2fa();
    const a = await request(app).post('/api/v1/mail/mailboxes/password').set(as(admin)).send({ local: 'admin', totp: code() });
    const b = await request(app).post('/api/v1/mail/mailboxes/password').set(as(admin)).send({ local: 'admin', totp: code() });
    expect(a.status).toBe(200);
    expect(a.body.data.password).not.toBe(b.body.data.password);
    expect(calls.map((c) => c.argv[0])).toEqual(['set-password', 'set-password']);
  });

  it('passes the helper’s refusal through with its reason, and audits it', async () => {
    const { admin, code } = await adminWith2fa();
    reply = () => ({ code: 2, stdout: JSON.stringify({ ok: false, code: 'APP_ACCOUNT', message: 'The platform logs in as support@dumuwaks.co.ke.' }) });
    const res = await request(app).post('/api/v1/mail/mailboxes/password').set(as(admin)).send({ local: 'support', totp: code() });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'APP_ACCOUNT', message: expect.stringContaining('platform logs in') });
    expect(res.body.data).toBeUndefined();
    expect((await MailAdminAudit.findOne().lean())).toMatchObject({ result: 'refused', code: 'APP_ACCOUNT' });
  });

  it('a helper failure is a 502 and audited as failed', async () => {
    const { admin, code } = await adminWith2fa();
    reply = () => ({ code: 1, stdout: JSON.stringify({ ok: false, code: 'FAILED', message: 'postmap exited 1' }) });
    const res = await request(app).post('/api/v1/mail/mailboxes').set(as(admin)).send({ local: 'wanjiku', totp: code() });
    expect(res.status).toBe(502);
    expect((await MailAdminAudit.findOne().lean())).toMatchObject({ result: 'failed', code: 'FAILED' });
  });

  it('refuses names the helper would refuse, before anything runs as root', async () => {
    const { admin, code } = await adminWith2fa();
    for (const local of ['../etc', 'a b', 'x@gmail.com', '-lead', 'dou..ble', 'a;rm -rf /']) {
      const res = await request(app).post('/api/v1/mail/mailboxes').set(as(admin)).send({ local, totp: code() });
      expect(res.status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });
});

describe('disable, enable and aliases', () => {
  it('runs exactly the verb of the route, with the target and actor', async () => {
    const { admin, code } = await adminWith2fa();
    const actor = String(admin._id);
    await request(app).post('/api/v1/mail/mailboxes/disable').set(as(admin)).send({ local: 'temp', totp: code(), verb: 'add-mailbox' }).expect(200);
    await request(app).post('/api/v1/mail/mailboxes/enable').set(as(admin)).send({ local: 'temp', totp: code() }).expect(200);
    const res = await request(app).post('/api/v1/mail/aliases').set(as(admin)).send({ local: 'sales', targets: ['support', 'Admin'], totp: code() });
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('sales@dumuwaks.co.ke now forwards to support@dumuwaks.co.ke, admin@dumuwaks.co.ke');
    await request(app).post('/api/v1/mail/aliases/remove').set(as(admin)).send({ local: 'sales', totp: code() }).expect(200);
    expect(calls.map((c) => c.argv)).toEqual([
      ['disable', 'temp', '--actor', actor],
      ['enable', 'temp', '--actor', actor],
      ['add-alias', 'sales', 'support,admin', '--actor', actor],
      ['remove-alias', 'sales', '--actor', actor],
    ]);
    expect(calls.every((c) => c.stdin === '')).toBe(true);
    expect(res.body.data.password).toBeUndefined();
  });

  it('alias targets must be our own names', async () => {
    const { admin, code } = await adminWith2fa();
    for (const targets of [[], ['someone@gmail.com'], Array(11).fill('admin')]) {
      expect((await request(app).post('/api/v1/mail/aliases').set(as(admin)).send({ local: 'sales', targets, totp: code() })).status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it('the audit lists who did what, newest first, with no passwords', async () => {
    const { admin, code } = await adminWith2fa();
    await request(app).post('/api/v1/mail/mailboxes').set(as(admin)).send({ local: 'one', totp: code() });
    await request(app).post('/api/v1/mail/mailboxes/disable').set(as(admin)).send({ local: 'one', totp: code() });
    const res = await request(app).get('/api/v1/mail/mailboxes/audit').set(as(admin));
    expect(res.status).toBe(200);
    expect(res.body.data.map((r) => r.verb)).toEqual(['disable', 'add-mailbox']);
    expect(res.body.data[0].actor.role).toBe('admin');
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);
  });
});
