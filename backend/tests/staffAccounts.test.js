/**
 * Staff accounts: provisioning, the last-admin guard, the role enum, admin
 * 2FA and what a support agent may reach.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const speakeasy = require('speakeasy');
const mongoose = require('mongoose');
const dbHandler = require('./utils/dbHandler');

jest.mock('../src/config/redis', () => ({
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn().mockResolvedValue('OK'),
  expire: jest.fn().mockResolvedValue(1),
  del: jest.fn().mockResolvedValue(0),
}));

const User = require('../src/models/User');
const { run, parseArgs } = require('../src/scripts/provision-staff');
const { protect, authorize } = require('../src/middleware/auth');

const NOW = Date.now();
const HOUR = 60 * 60 * 1000;
let n = 0;
const phone = () => `+2547${String(30000000 + ++n).slice(-8)}`;
const sign = (u, extra = {}) => jwt.sign({ id: u._id, ...extra }, process.env.JWT_SECRET, { expiresIn: '1h' });

const seedOld = async () => {
  // As found in production: admins and employees with no `status`, isActive true.
  await User.collection.insertMany([
    { firstName: 'Old', lastName: 'Admin', email: 'old1@ementech.co.ke', phoneNumber: phone(), role: 'admin', isActive: true, password: 'x', createdAt: new Date('2026-01-20') },
    { firstName: 'Old', lastName: 'Admin', email: 'old2@ementech.co.ke', phoneNumber: phone(), role: 'admin', isActive: true, password: 'x', createdAt: new Date('2026-01-20') },
    { firstName: 'Emp', lastName: 'One', email: 'emp1@gmail.com', phoneNumber: phone(), role: 'employee', isActive: true, password: 'x', createdAt: new Date('2026-01-21') },
    { firstName: 'Emp', lastName: 'Two', email: 'emp2@ementech.co.ke', phoneNumber: phone(), role: 'employee', isActive: true, password: 'x', createdAt: new Date('2026-01-21') },
  ]);
};

const applyArgs = ['--apply', '--admin-name', 'Asha Admin', '--admin-phone', '0711000001', '--support-name', 'Sam Support', '--support-phone', '0711000002'];
const snapshot = async () => (await User.collection.find({}, { projection: { updatedAt: 0 } }).sort({ email: 1 }).toArray());

describe('provision-staff', () => {
  beforeAll(async () => dbHandler.connect());
  afterAll(async () => dbHandler.closeDatabase());
  beforeEach(async () => {
    await User.collection.deleteMany({});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => console.warn.mockRestore());

  it('dry run changes nothing and sends nothing', async () => {
    await seedOld();
    const before = await snapshot();
    const sendReset = jest.fn();
    const plan = await run(User, parseArgs([]), { sendReset, now: NOW });
    expect(sendReset).not.toHaveBeenCalled();
    expect(await snapshot()).toEqual(before);
    expect(plan.mode).toBe('dry-run');
    expect(plan.oldAdmins).toHaveLength(2);
    expect(plan.oldAdmins[0]).toMatchObject({ role: 'admin', domain: 'ementech.co.ke', created: '2026-01-20', lastLogin: 'never', status: '(missing)' });
    expect(plan.employees.map((e) => e.domain).sort()).toEqual(['ementech.co.ke', 'gmail.com']);
    expect(JSON.stringify(plan)).not.toMatch(/old1@|emp1@|emp2@/);
  });

  it('--apply creates both accounts with no known password and sends each mailbox its reset link', async () => {
    const sendReset = jest.fn().mockResolvedValue({});
    await run(User, parseArgs(applyArgs), { sendReset, now: NOW });

    expect(sendReset.mock.calls.map(([u]) => u.email).sort()).toEqual(['admin@dumuwaks.co.ke', 'support@dumuwaks.co.ke']);
    const admin = await User.findOne({ email: 'admin@dumuwaks.co.ke' }).select('+password +passwordResetToken');
    expect(admin).toMatchObject({ role: 'admin', status: 'active', isEmailVerified: true, firstName: 'Asha', lastName: 'Admin', phoneNumber: '0711000001' });
    expect(admin.twoFactorEnabled).toBe(false);
    // The token sent is the one stored (hashed); the password is a bcrypt hash of something nobody has.
    const sentToken = sendReset.mock.calls.find(([u]) => u.email === 'admin@dumuwaks.co.ke')[1];
    expect(admin.passwordResetToken).toBe(crypto.createHash('sha256').update(sentToken).digest('hex'));
    expect(admin.password).toMatch(/^\$2[aby]\$/);
    expect((await User.findOne({ email: 'support@dumuwaks.co.ke' })).role).toBe('support');
  });

  it('--apply twice gives the same result and sends nothing the second time', async () => {
    const sendReset = jest.fn().mockResolvedValue({});
    await run(User, parseArgs(applyArgs), { sendReset, now: NOW });
    const after1 = await snapshot();
    await run(User, parseArgs(applyArgs), { sendReset, now: NOW + 60 * 1000 });
    expect(sendReset).toHaveBeenCalledTimes(2);
    expect(await snapshot()).toEqual(after1);
  });

  it('refuses --apply without the phone numbers it needs to create an account', async () => {
    await expect(run(User, parseArgs(['--apply']), { sendReset: jest.fn(), now: NOW })).rejects.toThrow(/--admin-phone/);
  });

  describe('last-admin guard', () => {
    const provisionAndLogin = async ({ loggedInAgo, twoFactor }) => {
      await seedOld();
      await run(User, parseArgs(applyArgs), { sendReset: jest.fn().mockResolvedValue({}), now: NOW });
      await User.updateOne(
        { email: 'admin@dumuwaks.co.ke' },
        { $set: { twoFactorEnabled: twoFactor, ...(loggedInAgo != null && { loginHistory: [{ timestamp: new Date(NOW - loggedInAgo) }] }) } }
      );
    };
    const oldStatuses = async () => (await User.collection.find({ email: /@ementech\.co\.ke$/, role: 'admin' }).toArray()).map((u) => [u.status, u.isActive]);

    it('refuses while the new admin has never logged in', async () => {
      await provisionAndLogin({ loggedInAgo: null, twoFactor: true });
      const plan = await run(User, parseArgs(['--apply', '--retire-old-admins']), { sendReset: jest.fn(), now: NOW });
      expect(plan.refused).toBe('NO_RECENT_ADMIN');
      expect(await oldStatuses()).toEqual([[undefined, true], [undefined, true]]);
    });

    it('refuses when the last login was over 24 h ago, or 2FA is off', async () => {
      await provisionAndLogin({ loggedInAgo: 25 * HOUR, twoFactor: true });
      expect((await run(User, parseArgs(['--apply', '--retire-old-admins']), { sendReset: jest.fn(), now: NOW })).refused).toBe('NO_RECENT_ADMIN');
      await User.updateOne({ email: 'admin@dumuwaks.co.ke' }, { $set: { twoFactorEnabled: false, loginHistory: [{ timestamp: new Date(NOW - HOUR) }] } });
      expect((await run(User, parseArgs(['--apply', '--retire-old-admins']), { sendReset: jest.fn(), now: NOW })).refused).toBe('NO_RECENT_ADMIN');
    });

    it('retires (never deletes) the old admins once the new one has logged in with 2FA', async () => {
      await provisionAndLogin({ loggedInAgo: HOUR, twoFactor: true });
      const plan = await run(User, parseArgs(['--apply', '--retire-old-admins']), { sendReset: jest.fn(), now: NOW });
      expect(plan.refused).toBeUndefined();
      expect(await oldStatuses()).toEqual([['deactivated', false], ['deactivated', false]]);
      expect(await User.countDocuments({ role: 'admin' })).toBe(3);
    });
  });

  it.each([
    ['support', { role: 'support', status: 'active' }],
    ['inactive', { role: 'customer', status: 'deactivated' }],
  ])('--map-employee-to %s', async (target, expected) => {
    await seedOld();
    await run(User, parseArgs(['--apply', '--map-employee-to', target, ...applyArgs.slice(1)]), { sendReset: jest.fn().mockResolvedValue({}), now: NOW });
    const emps = await User.collection.find({ email: /^emp/ }).toArray();
    for (const e of emps) expect(e).toMatchObject(expected);
    expect(await User.collection.countDocuments({ role: 'employee' })).toBe(0);
  });
});

describe('role enum', () => {
  beforeAll(async () => dbHandler.connect());
  afterAll(async () => dbHandler.closeDatabase());
  beforeEach(async () => User.collection.deleteMany({}));

  const base = () => ({ firstName: 'R', lastName: 'E', email: `r${++n}@example.com`, phoneNumber: phone(), password: 'SecurePass123!' });

  it('cannot be written by create, save, updateOne, updateMany, findOneAndUpdate, findByIdAndUpdate, replaceOne or insertMany', async () => {
    await expect(User.create({ ...base(), role: 'employee' })).rejects.toThrow();
    const u = await User.create(base());
    u.role = 'employee';
    await expect(u.save()).rejects.toThrow();
    await expect(User.updateOne({ _id: u._id }, { role: 'employee' })).rejects.toThrow(/Invalid role/);
    await expect(User.updateOne({ _id: u._id }, { $set: { role: 'employee' } })).rejects.toThrow(/Invalid role/);
    await expect(User.updateMany({}, { $set: { role: 'boss' } })).rejects.toThrow(/Invalid role/);
    await expect(User.findOneAndUpdate({ _id: u._id }, { $set: { role: 'employee' } })).rejects.toThrow(/Invalid role/);
    await expect(User.findByIdAndUpdate(u._id, { role: 'employee' })).rejects.toThrow(/Invalid role/);
    await expect(User.replaceOne({ _id: u._id }, { ...base(), role: 'employee' })).rejects.toThrow(/Invalid role/);
    await expect(User.insertMany([{ ...base(), role: 'employee' }])).rejects.toThrow();
    expect((await User.findById(u._id)).role).toBe('customer');
    // Valid roles still go through.
    await User.updateOne({ _id: u._id }, { $set: { role: 'support' } });
    expect((await User.findById(u._id)).role).toBe('support');
  });
});

describe('admin 2FA and support access', () => {
  let app;
  beforeAll(async () => {
    await dbHandler.connect();
    app = express();
    app.set('trust proxy', true);
    app.use(express.json());
    app.use('/api/v1/auth', require('../src/routes/auth.routes'));
    // Probe routes, limited like real ones so they model production routes.
    const probeLimit = rateLimit({ windowMs: 60 * 1000, max: 1000, standardHeaders: true, legacyHeaders: false });
    app.get('/api/v1/admin/thing', probeLimit, protect, authorize('admin'), (req, res) => res.json({ ok: true }));
    app.get('/api/v1/bookings/thing', probeLimit, protect, authorize('admin', 'support'), (req, res) => res.json({ ok: true }));
  });
  afterAll(async () => dbHandler.closeDatabase());
  beforeEach(async () => {
    await User.collection.deleteMany({});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => console.warn.mockRestore());

  const make = (role, extra = {}) =>
    User.create({ firstName: 'S', lastName: 'T', email: `s${++n}@example.com`, phoneNumber: phone(), password: 'SecurePass123!', role, status: 'active', ...extra });

  it('an admin without 2FA can only reach setup: everything else is 403 TWO_FACTOR_REQUIRED', async () => {
    const admin = await make('admin');
    const t = sign(admin);
    const res = await request(app).get('/api/v1/admin/thing').set('Authorization', `Bearer ${t}`);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('TWO_FACTOR_REQUIRED');
    expect((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${t}`)).status).toBe(200);
  });

  it('2FA can be set up and enabled (it never could before), the secret is stored encrypted, and login then asks for a code', async () => {
    const admin = await make('admin');
    const t = sign(admin);
    const setup = await request(app).post('/api/v1/auth/setup-2fa').set('Authorization', `Bearer ${t}`);
    expect(setup.status).toBe(200);
    const stored = await User.findById(admin._id).lean();
    expect(stored.twoFactorSecret).toBeTruthy();
    expect(stored.twoFactorSecret).not.toBe(setup.body.secret);

    const bad = await request(app).post('/api/v1/auth/enable-2fa').set('Authorization', `Bearer ${t}`).send({ code: '000000' });
    expect(bad.status).toBe(400);
    const code = speakeasy.totp({ secret: setup.body.secret, encoding: 'base32' });
    const ok = await request(app).post('/api/v1/auth/enable-2fa').set('Authorization', `Bearer ${t}`).send({ code });
    expect(ok.status).toBe(200);
    expect((await User.findById(admin._id)).twoFactorEnabled).toBe(true);
    expect((await request(app).get('/api/v1/admin/thing').set('Authorization', `Bearer ${t}`)).status).toBe(200);

    const login = await request(app).post('/api/v1/auth/login').set('X-Forwarded-For', '10.9.0.1').send({ email: admin.email, password: 'SecurePass123!' });
    expect(login.body.requires2FA).toBe(true);
    expect(login.body.token).toBeUndefined();
    const v = await request(app).post('/api/v1/auth/verify-2fa').set('X-Forwarded-For', '10.9.0.1')
      .send({ tempToken: login.body.tempToken, code: speakeasy.totp({ secret: setup.body.secret, encoding: 'base32' }) });
    expect(v.status).toBe(200);
    expect(v.body.user.twoFactorEnabled).toBe(true);
    const after = await User.findById(admin._id);
    expect(after.lastLogin).toBeInstanceOf(Date);
    expect(after.loginHistory.at(-1).device).toBeDefined();
  });

  it('an admin cannot turn 2FA off', async () => {
    const admin = await make('admin', { twoFactorEnabled: true, twoFactorSecret: 'x' });
    const res = await request(app).post('/api/v1/auth/disable-2fa').set('Authorization', `Bearer ${sign(admin)}`).send({ code: '123456', password: 'SecurePass123!' });
    expect(res.status).toBe(403);
  });

  it('a support user is refused admin routes and allowed support routes', async () => {
    const agent = await make('support');
    const t = sign(agent);
    expect((await request(app).get('/api/v1/admin/thing').set('Authorization', `Bearer ${t}`)).status).toBe(403);
    expect((await request(app).get('/api/v1/bookings/thing').set('Authorization', `Bearer ${t}`)).status).toBe(200);
  });

  it('login stores lastLogin, which the schema now has', async () => {
    const c = await make('customer');
    await request(app).post('/api/v1/auth/login').set('X-Forwarded-For', '10.9.0.2').send({ email: c.email, password: 'SecurePass123!' });
    expect((await User.findById(c._id)).lastLogin).toBeInstanceOf(Date);
    expect(mongoose.connection.readyState).toBe(1);
  });
});
