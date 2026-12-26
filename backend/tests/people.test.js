/**
 * The people desk: support and admin find, view, fix, note, email and make
 * accounts for customers and providers; never for staff; every change audited.
 */
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('./utils/dbHandler');

jest.mock('../src/services/email.service', () => ({
  sendEmail: jest.fn().mockResolvedValue({}),
  sendVerificationEmail: jest.fn().mockResolvedValue({}),
  sendAccountMadeEmail: jest.fn().mockResolvedValue({}),
  sendPasswordResetEmail: jest.fn().mockResolvedValue({}),
}));

const email = require('../src/services/email.service');
const User = require('../src/models/User');
const AdminAudit = require('../src/models/AdminAudit');
const StaffNote = require('../src/models/StaffNote');

let app;
let support;
let admin;
let customer;
let provider;
const auth = (u) => `Bearer ${jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;
const as = (u) => ({
  get: (p) => request(app).get(`/api/v1/people${p}`).set('Authorization', auth(u)),
  post: (p, b) => request(app).post(`/api/v1/people${p}`).set('Authorization', auth(u)).send(b),
  patch: (p, b) => request(app).patch(`/api/v1/people${p}`).set('Authorization', auth(u)).send(b),
});

beforeAll(async () => {
  await db.connect();
  app = express();
  app.use(express.json());
  app.use('/api/v1/people', require('../src/routes/people.routes'));
});
afterAll(() => db.closeDatabase());
beforeEach(async () => {
  jest.clearAllMocks();
  await Promise.all([User, AdminAudit, StaffNote].map((m) => m.collection.deleteMany({})));
  support = await db.createTestUser({ role: 'support', firstName: 'Sue' });
  admin = await db.createTestUser({ role: 'admin', twoFactorEnabled: true });
  customer = await db.createTestUser({ firstName: 'Wanjiku', lastName: 'Mwangi', phoneNumber: '0712345678', email: 'wanjiku@dumuwaks-test.co.ke' });
  provider = await db.createTestUser({ role: 'technician', firstName: 'Otieno', lastName: 'Ouma', providerTitle: 'fundi' });
});

describe('who may use it', () => {
  it('customers and providers may not', async () => {
    expect((await as(customer).get('')).status).toBe(403);
    expect((await as(provider).get(`/${customer._id}`)).status).toBe(403);
  });

  it('staff accounts are not on it and cannot be changed through it', async () => {
    const rows = (await as(support).get('?q=Sue')).body.data.rows;
    expect(rows).toEqual([]);
    expect((await as(support).get(`/${admin._id}`)).status).toBe(403);
    expect((await as(support).patch(`/${admin._id}`, { firstName: 'X' })).status).toBe(403);
    expect((await as(support).post(`/${admin._id}/email`, { subject: 'Hi', message: 'Hi' })).status).toBe(403);
  });
});

describe('finding people', () => {
  it('by name, email, or phone written any way', async () => {
    const ids = async (q) => (await as(support).get(`?q=${encodeURIComponent(q)}`)).body.data.rows.map((r) => r._id);
    expect(await ids('wanjiku')).toEqual([String(customer._id)]);
    expect(await ids('Wanjiku Mwangi')).toEqual([String(customer._id)]);
    expect(await ids('wanjiku@dumuwaks-test.co.ke')).toEqual([String(customer._id)]);
    expect(await ids('+254 712 345 678')).toEqual([String(customer._id)]);
    expect(await ids('0712-345-678')).toEqual([String(customer._id)]);
    expect(await ids('.*')).toEqual([]);
  });

  it('by role, with contact choices shown', async () => {
    const res = await as(support).get('?role=technician');
    expect(res.body.data.rows).toHaveLength(1);
    expect(res.body.data.rows[0]).toMatchObject({ name: 'Otieno Ouma', providerTitle: 'fundi', channels: ['email', 'whatsapp', 'sms', 'call'] });
  });
});

describe('one person', () => {
  it('shows their account and history', async () => {
    const res = await as(support).get(`/${customer._id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.person).toMatchObject({ name: 'Wanjiku Mwangi', email: 'wanjiku@dumuwaks-test.co.ke' });
    for (const k of ['bookings', 'tickets', 'whatsapp', 'emails', 'notes', 'history']) expect(Array.isArray(res.body.data[k])).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/password|twoFactorSecret|refreshTokens/);
  });
});

describe('fixing details', () => {
  it('support fixes a phone number and contact choices; the audit names fields, not values', async () => {
    const res = await as(support).patch(`/${customer._id}`, { phoneNumber: '0722 000 111', contactChannels: { sms: false } });
    expect(res.status).toBe(200);
    const u = await User.findById(customer._id).lean();
    expect(u.phoneNumber).toBe('0722000111');
    expect(u.contactChannels).toMatchObject({ sms: false, updatedVia: 'staff' });
    const row = await AdminAudit.findOne({ action: 'people.update' }).lean();
    expect(row.detail.fields).toEqual(['phoneNumber', 'contactChannels']);
    expect(JSON.stringify(row)).not.toContain('0722000111');
  });

  it('a new email is unproven, and they get a link to confirm it', async () => {
    const res = await as(support).patch(`/${customer._id}`, { email: 'New@Example.org' });
    expect(res.body.data).toMatchObject({ changed: ['email'], verificationSent: true });
    const u = await User.findById(customer._id).lean();
    expect(u).toMatchObject({ email: 'new@example.org', isEmailVerified: false });
    expect(email.sendVerificationEmail).toHaveBeenCalledTimes(1);
  });

  it('refuses an email another account has, and bad values', async () => {
    expect((await as(support).patch(`/${customer._id}`, { email: provider.email })).status).toBe(409);
    expect((await as(support).patch(`/${customer._id}`, { phoneNumber: 'call me' })).status).toBe(400);
    expect((await as(support).patch(`/${customer._id}`, { firstName: '<b>' })).status).toBe(400);
    expect((await as(support).patch(`/${customer._id}`, { contactChannels: { email: false, whatsapp: false, sms: false, call: false } })).status).toBe(400);
    expect((await as(support).patch(`/${customer._id}`, { providerTitle: 'pro' })).status).toBe(400);
  });

  it('a name checked against an ID changes only by an admin', async () => {
    await User.updateOne({ _id: provider._id }, { $set: { 'kyc.verified': true } });
    expect((await as(support).patch(`/${provider._id}`, { firstName: 'Odhiambo' })).status).toBe(409);
    expect((await as(admin).patch(`/${provider._id}`, { firstName: 'Odhiambo' })).status).toBe(200);
  });

  it('support sets what a provider is called', async () => {
    await as(support).patch(`/${provider._id}`, { providerTitle: 'Mpiga picha' });
    expect((await User.findById(provider._id).lean()).providerTitle).toBe('Mpiga picha');
  });
});

describe('making accounts', () => {
  const body = { role: 'technician', firstName: 'Achieng', lastName: 'Atieno', email: 'achieng@dumuwaks-test.co.ke', phoneNumber: '0733 111 222', providerTitle: 'Photographer', city: 'Kisumu', contactChannels: { email: false, whatsapp: true, sms: true, call: true } };

  it('makes a provider and emails them a link to choose a password', async () => {
    const res = await as(support).post('', body);
    expect(res.status).toBe(201);
    const u = await User.findById(res.body.data._id).select('+passwordResetToken').lean();
    expect(u).toMatchObject({ role: 'technician', providerTitle: 'Photographer', phoneNumber: '0733111222', isEmailVerified: false });
    expect(u.location.city).toBe('Kisumu');
    expect(u.passwordResetExpires.getTime()).toBeGreaterThan(Date.now() + 2 * 24 * 3600 * 1000);
    expect(email.sendAccountMadeEmail).toHaveBeenCalledTimes(1);
    expect(await AdminAudit.countDocuments({ action: 'people.create', target: u._id })).toBe(1);
  });

  it('points to the existing account instead of making a second one', async () => {
    const res = await as(support).post('', { ...body, email: 'other@dumuwaks-test.co.ke', phoneNumber: '+254712345678' });
    expect(res.status).toBe(409);
    expect(res.body.existing).toBe(String(customer._id));
  });

  it('never makes staff', async () => {
    const res = await as(admin).post('', { ...body, role: 'admin' });
    expect(res.status).toBe(400);
  });
});

describe('notes and email', () => {
  it('keeps a note with who wrote it', async () => {
    await as(support).post(`/${provider._id}/notes`, { text: 'Prefers calls after 5pm' });
    const res = await as(admin).get(`/${provider._id}`);
    expect(res.body.data.notes[0]).toMatchObject({ text: 'Prefers calls after 5pm', by: `Sue ${support.lastName}` });
  });

  it('support can email anyone', async () => {
    const res = await as(support).post(`/${provider._id}/email`, { subject: 'Your profile', message: 'Please add photos of your work.' });
    expect(res.status).toBe(200);
    expect(email.sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: provider.email, subject: 'Your profile' }));
    expect(await AdminAudit.countDocuments({ action: 'email.direct', target: provider._id })).toBe(1);
  });
});
