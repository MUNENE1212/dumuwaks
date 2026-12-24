/** Staff accounts: invite, hand over, reset, roles, deactivate. Mail is faked; everything else is real. */
const mockMail = { sent: [], fails: false };
jest.mock('../src/services/email.service', () => ({
  sendStaffLinkEmail: async (user, token, kind) => {
    if (mockMail.fails) throw new Error('smtp down');
    mockMail.sent.push({ to: user.email, token, kind });
  },
  sendPasswordChangedEmail: async () => {},
  sendVerificationEmail: async () => {},
}));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const speakeasy = require('speakeasy');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const AdminAudit = require('../src/models/AdminAudit');
const { recover } = require('../src/scripts/recover-staff');

const { sent } = mockMail;
const URL = '/api/v1/admin/staff';
let app;
let admin;
let code;
const as = (u, iat) => ({ Authorization: `Bearer ${jwt.sign({ id: u._id, ...(iat && { iat }) }, process.env.JWT_SECRET, { expiresIn: '1h' })}` });
const post = (path, body, who = admin) => request(app).post(`${URL}${path}`).set(as(who)).send({ totp: code(), ...body });
const NEW = { firstName: 'Wanjiku', lastName: 'Kamau', email: 'wanjiku@example.com', phoneNumber: '0712 000 111', role: 'support' };

beforeAll(async () => {
  await db.connect();
  app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use(URL, require('../src/routes/staff.routes'));
  app.use('/api/v1/admin', require('../src/routes/admin.routes'));
  app.use('/api/v1/auth', require('../src/routes/auth.routes'));
  app.use('/api/v1/users', require('../src/routes/user.routes'));
});
afterAll(() => db.closeDatabase());
beforeEach(async () => {
  await User.collection.deleteMany({});
  await AdminAudit.collection.deleteMany({});
  sent.length = 0;
  mockMail.fails = false;
  admin = await db.createTestAdmin();
  const secret = speakeasy.generateSecret({ length: 20 }).base32;
  await User.updateOne({ _id: admin._id }, { $set: { twoFactorSecret: secret, twoFactorEnabled: true } });
  code = () => speakeasy.totp({ secret, encoding: 'base32' });
});

it('only admins, and only with a current authenticator code', async () => {
  const cc = await db.createTestUser({ role: 'support' });
  expect((await request(app).get(URL).set(as(cc))).status).toBe(403);
  expect((await post('', NEW, cc)).status).toBe(403);
  const wrong = await post('', { ...NEW, totp: code() === '000000' ? '111111' : '000000' });
  expect([wrong.status, wrong.body.code]).toEqual([403, 'BAD_TOTP']);
  expect(await User.countDocuments({ email: NEW.email })).toBe(0);
  expect(await AdminAudit.findOne().lean()).toMatchObject({ action: 'staff.invite', result: 'refused', code: 'BAD_TOTP' });
});

it('invite: emails a link that sets the password; the response shows no secret', async () => {
  const res = await post('', NEW);
  expect(res.status).toBe(201);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ to: NEW.email, kind: 'invite' });
  expect(JSON.stringify(res.body)).not.toContain(sent[0].token);
  const user = await User.findOne({ email: NEW.email });
  expect(user).toMatchObject({ role: 'support', status: 'active', isEmailVerified: false, phoneNumber: '0712000111' });

  const set = await request(app).post(`/api/v1/auth/reset-password/${sent[0].token}`).send({ password: 'Fresh-Passw0rd!' });
  expect(set.status).toBe(200);
  expect((await User.findById(user._id)).isEmailVerified).toBe(true);

  const again = await post('', { ...NEW, phoneNumber: '0712000222' });
  expect([again.status, again.body.code]).toEqual([409, 'IN_USE']);
  expect((await post('', { ...NEW, email: 'x@example.com', phoneNumber: '0712000333', role: 'customer' })).status).toBe(400);
});

it('says so when the email could not be sent, and keeps the account', async () => {
  mockMail.fails = true;
  const res = await post('', NEW);
  expect(res.status).toBe(201);
  expect(res.body.data.mailed).toBe(false);
  expect(res.body.message).toMatch(/could not be sent/);
});

it('handover: same account, new person; old password, sessions and authenticator are gone', async () => {
  const old = await db.createTestUser({ role: 'support', email: 'desk@example.com' });
  await User.updateOne({ _id: old._id }, { $set: { twoFactorEnabled: true, twoFactorSecret: 'ABC' } });
  const before = await User.findById(old._id).select('+password');
  const session = as(old, Math.floor(Date.now() / 1000) - 60);
  expect((await request(app).get('/api/v1/auth/me').set(session)).status).toBe(200);

  expect((await post(`/${old._id}/handover`, {})).status).toBe(400); // needs the new person's name and phone
  const res = await post(`/${old._id}/handover`, { firstName: 'Otieno', lastName: 'Ouma', phoneNumber: '0733000111' });
  expect(res.status).toBe(200);
  const after = await User.findById(old._id).select('+password +twoFactorSecret');
  expect(after).toMatchObject({ firstName: 'Otieno', email: 'desk@example.com', role: 'support', twoFactorEnabled: false });
  expect(after.twoFactorSecret).toBeUndefined();
  expect(after.password).not.toBe(before.password);
  expect((await request(app).get('/api/v1/auth/me').set(session)).status).toBe(401);
  expect(sent[0]).toMatchObject({ to: 'desk@example.com', kind: 'handover' });
});

it('handover keeps a number another account shares; a new number must still be free', async () => {
  // As in production: support@ is on the same business number as admin@ and a customer.
  // Production has no unique index on the phone (autoIndex is off); the test database does.
  await User.collection.dropIndex('phoneNumber_1');
  const shared = '0799954672';
  await User.updateOne({ _id: admin._id }, { $set: { phoneNumber: shared } });
  const desk = await db.createTestUser({ role: 'support', email: 'desk2@example.com' });
  await User.updateOne({ _id: desk._id }, { $set: { phoneNumber: shared } });
  const taken = await db.createTestUser({ role: 'customer' });

  const keep = await post(`/${desk._id}/handover`, { firstName: 'Neema', lastName: 'Achieng', phoneNumber: '0799 954 672' });
  expect(keep.status).toBe(200);
  expect(await User.findById(desk._id)).toMatchObject({ firstName: 'Neema', phoneNumber: shared });

  const clash = await post(`/${desk._id}/handover`, { firstName: 'Neema', lastName: 'Achieng', phoneNumber: taken.phoneNumber });
  expect([clash.status, clash.body.code]).toEqual([409, 'IN_USE']);
  expect((await User.findById(desk._id)).phoneNumber).toBe(shared);

  await User.collection.deleteMany({});
  await User.collection.createIndex({ phoneNumber: 1 }, { unique: true }); // as the other tests expect
});

it('an admin may hand over their own account, but not demote, deactivate or reset themselves', async () => {
  for (const [action, body] of [['role', { role: 'support' }], ['deactivate', {}], ['reset-2fa', {}], ['reset-password', {}]]) {
    const res = await post(`/${admin._id}/${action}`, body);
    expect([action, res.status, res.body.code]).toEqual([action, 409, 'SELF']);
  }
  expect(await User.findById(admin._id)).toMatchObject({ role: 'admin', status: 'active', twoFactorEnabled: true });
  expect((await post(`/${admin._id}/handover`, { firstName: 'New', lastName: 'Admin', phoneNumber: '0733000222' })).status).toBe(200);
});

it('reset password, reset 2FA, role, deactivate and activate; each recorded', async () => {
  const cc = await db.createTestUser({ role: 'support' });
  const session = () => as(cc, Math.floor(Date.now() / 1000) - 60);
  expect((await post(`/${cc._id}/reset-password`)).status).toBe(200);
  expect(sent[0].kind).toBe('reset');
  expect((await post(`/${cc._id}/reset-2fa`)).status).toBe(200);
  expect((await post(`/${cc._id}/role`, { role: 'admin' })).status).toBe(200);
  expect((await post(`/${cc._id}/role`, { role: 'root' })).status).toBe(400);
  expect((await post(`/${cc._id}/deactivate`, { reason: 'left' })).status).toBe(200);
  expect((await request(app).get('/api/v1/auth/me').set(session())).status).toBe(403);
  expect((await post(`/${cc._id}/activate`)).status).toBe(200);
  const rows = await AdminAudit.find({ result: 'ok' }).sort({ _id: 1 }).lean();
  expect(rows.map((r) => r.action)).toEqual(['staff.reset-password', 'staff.reset-2fa', 'staff.role', 'staff.deactivate', 'staff.activate']);
  expect(rows[2].detail).toEqual({ from: 'support', to: 'admin' });
  expect(JSON.stringify(rows)).not.toContain(sent[0].token);
});

it('lists and can fix old accounts with a retired role or no status', async () => {
  const old = await db.createTestUser({ role: 'support', email: 'old@example.com' });
  await User.collection.updateOne({ _id: old._id }, { $set: { role: 'employee' }, $unset: { status: '' } });
  const { body } = await request(app).get(URL).set(as(admin));
  const row = body.data.people.find((p) => p._id === String(old._id));
  expect(row).toMatchObject({ role: 'employee', roleKnown: false, status: 'not set' });
  expect(JSON.stringify(body)).not.toMatch(/"password"|twoFactorSecret|passwordResetToken/);

  expect((await post(`/${old._id}/activate`)).body.code).toBe('ROLE_FIRST');
  expect((await post(`/${old._id}/role`, { role: 'support' })).status).toBe(200);
  expect((await post(`/${old._id}/activate`)).status).toBe(200);
  expect(await User.findById(old._id)).toMatchObject({ role: 'support', status: 'active' });
});

it('customers are not staff, and the general user routes cannot touch staff or give staff roles', async () => {
  const customer = await db.createTestUser();
  const cc = await db.createTestUser({ role: 'support' });
  expect((await post(`/${customer._id}/role`, { role: 'admin' })).body.code).toBe('NOT_STAFF');
  const api = (verb, path, body) => request(app)[verb](`/api/v1/admin${path}`).set(as(admin)).send(body);
  for (const [verb, path, body] of [
    ['patch', `/users/${customer._id}`, { role: 'admin' }],
    ['patch', `/users/${cc._id}`, { firstName: 'Changed' }],
    ['patch', `/users/${cc._id}/status`, { status: 'suspended' }],
    ['delete', `/users/${cc._id}`, {}],
  ]) {
    const res = await api(verb, path, body);
    expect([path, res.status, res.body.code]).toEqual([path, 403, 'USE_STAFF']);
  }
  // The profile routes are no way round it either
  const me = (verb, user, body) => request(app)[verb](`/api/v1/users/${user._id}`).set(as(admin)).send(body);
  expect((await me('put', cc, { firstName: 'Changed' })).body.code).toBe('USE_STAFF');
  expect((await me('delete', cc)).body.code).toBe('USE_STAFF');
  expect((await me('delete', admin)).body.code).toBe('USE_STAFF');
  expect((await me('put', customer, { role: 'admin', status: 'banned' })).body.code).toBe('USE_STAFF');
  await me('put', admin, { status: 'suspended', role: 'support' });
  expect(await User.findById(admin._id)).toMatchObject({ role: 'admin', status: 'active' });
  expect(await User.findById(cc._id)).toMatchObject({ role: 'support', status: 'active' });
  expect(await User.findById(customer._id)).toMatchObject({ role: 'customer', status: 'active' });
  expect((await api('patch', `/users/${customer._id}/status`, { status: 'suspended', reason: 'test' })).status).toBe(200);
});

it('the audit cannot be changed or deleted through the model', async () => {
  const row = await AdminAudit.create({ action: 'staff.test' });
  await expect(AdminAudit.updateOne({ _id: row._id }, { action: 'x' })).rejects.toThrow('append-only');
  await expect(AdminAudit.findByIdAndDelete(row._id)).rejects.toThrow('append-only');
  await expect(AdminAudit.deleteMany({})).rejects.toThrow('append-only');
  row.action = 'x';
  await expect(row.save()).rejects.toThrow('append-only');
});

it('recovery on the server: checks first, then unlocks one staff account by its own email', async () => {
  const customer = await db.createTestUser();
  await expect(recover(customer.email, true)).rejects.toThrow('No staff account');
  expect(await recover(admin.email, false)).toMatchObject({ applied: false, twoFactor: true });
  expect(sent).toHaveLength(0);
  expect(await recover(admin.email, true)).toMatchObject({ applied: true, mailed: true });
  expect((await User.findById(admin._id)).twoFactorEnabled).toBe(false);
  expect(sent[0]).toMatchObject({ to: admin.email, kind: 'reset' });
});
