/**
 * How people are reached, and what providers are called.
 *
 * - Sign-up records the channels chosen (any or all, at least one) and a
 *   provider's chosen title; a bad choice refuses the sign-up and writes nothing.
 * - Settings read and change them; campaigns skip people who turned email off,
 *   and WhatsApp updates skip people who turned WhatsApp off.
 * - Unset channels count as on, so people who signed up before keep their updates.
 */
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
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
const prefs = require('../src/services/contactPrefs');
const { skipReason } = require('../src/services/email/campaignSender');
const { shouldSend } = require('../src/services/whatsapp/notifier.service');

let app;
let ip = 0;
const token = (u) => `Bearer ${jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;
const signUp = (extra) =>
  request(app)
    .post('/api/v1/auth/register')
    .set('X-Forwarded-For', `10.7.0.${++ip}`)
    .send({ firstName: 'Achieng', lastName: 'Otieno', email: `p${ip}@dumuwaks-test.co.ke`, phoneNumber: `+2547120001${String(ip).padStart(2, '0')}`, password: 'SecurePass123!', ...extra });

beforeAll(async () => {
  await dbHandler.connect();
  app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api/v1/auth', require('../src/routes/auth.routes'));
  app.use('/api/v1/notifications', require('../src/routes/notification.routes'));
  app.use('/api/v1/users', require('../src/routes/user.routes'));
});
afterAll(() => dbHandler.closeDatabase());
beforeEach(() => User.collection.deleteMany({}));

describe('the rules', () => {
  it('reads channels: booleans only, at least one on, unknown names refused', () => {
    expect(prefs.readChannels({ whatsapp: false, email: false })).toEqual({ email: false, whatsapp: false, sms: true, call: true });
    expect(() => prefs.readChannels({ email: false, whatsapp: false, sms: false, call: false })).toThrow(/at least one/);
    expect(() => prefs.readChannels({ email: 'no' })).toThrow(prefs.ContactPrefsError);
    expect(() => prefs.readChannels({ pigeon: true })).toThrow(/Unknown/);
    expect(() => prefs.readChannels(['email'])).toThrow(prefs.ContactPrefsError);
  });

  it('reads titles: the four words, or the provider’s own', () => {
    expect(prefs.readTitle('Fundi')).toBe('fundi');
    expect(prefs.readTitle('  Wedding   photographer ')).toBe('Wedding photographer');
    expect(prefs.readTitle('Mpishi wa harusi')).toBe('Mpishi wa harusi');
    expect(prefs.readTitle('')).toBeNull();
    for (const bad of ['x', 'a'.repeat(41), '<b>pro</b>', 'https://spam', 42]) {
      expect(() => prefs.readTitle(bad)).toThrow(prefs.ContactPrefsError);
    }
  });

  it('unset means on', () => {
    expect(prefs.channelsOf({})).toEqual(['email', 'whatsapp', 'sms', 'call']);
    expect(prefs.channelsOf({ contactChannels: { sms: false } })).toEqual(['email', 'whatsapp', 'call']);
  });
});

describe('sign-up', () => {
  it('keeps the channels and the title a provider chose', async () => {
    const res = await signUp({ role: 'technician', contactChannels: { email: false, whatsapp: true, sms: false, call: true }, providerTitle: 'Photographer' });
    expect(res.status).toBe(201);
    const u = await User.findOne({ role: 'technician' }).lean();
    expect(u.contactChannels).toMatchObject({ email: false, whatsapp: true, sms: false, call: true, updatedVia: 'register' });
    expect(u.providerTitle).toBe('Photographer');
  });

  it('a customer has no provider title, whatever is sent', async () => {
    await signUp({ role: 'customer', providerTitle: 'Pro' });
    expect((await User.findOne({}).lean()).providerTitle).toBeUndefined();
  });

  it('all channels off refuses the sign-up and writes nothing', async () => {
    const res = await signUp({ contactChannels: { email: false, whatsapp: false, sms: false, call: false } });
    expect(res.status).toBe(400);
    expect(await User.countDocuments()).toBe(0);
  });

  it('a bad title refuses the sign-up', async () => {
    const res = await signUp({ role: 'technician', providerTitle: '<script>' });
    expect(res.status).toBe(400);
    expect(await User.countDocuments()).toBe(0);
  });

  it('no choice sent still signs up, with every channel counted as on', async () => {
    expect((await signUp({})).status).toBe(201);
    expect(prefs.channelsOf(await User.findOne({}).lean())).toHaveLength(4);
  });
});

describe('settings', () => {
  it('reads and changes channels, and refuses turning the last one off', async () => {
    const u = await dbHandler.createTestUser();
    const get = await request(app).get('/api/v1/notifications/preferences').set('Authorization', token(u));
    expect(get.body.preferences.contactChannels).toEqual({ email: true, whatsapp: true, sms: true, call: true });

    const put = await request(app).put('/api/v1/notifications/preferences').set('Authorization', token(u)).send({ contactChannels: { sms: false, call: false, email: false } });
    expect(put.status).toBe(200);
    expect(put.body.preferences.contactChannels).toEqual({ email: false, whatsapp: true, sms: false, call: false });
    expect((await User.findById(u._id).lean()).contactChannels.updatedVia).toBe('settings');

    const last = await request(app).put('/api/v1/notifications/preferences').set('Authorization', token(u)).send({ contactChannels: { whatsapp: false } });
    expect(last.status).toBe(400);
    expect((await User.findById(u._id).lean()).contactChannels.whatsapp).toBe(true);
  });

  it('a provider changes what they are called; a customer cannot set one', async () => {
    const t = await dbHandler.createTestUser({ role: 'technician' });
    const ok = await request(app).put(`/api/v1/users/${t._id}`).set('Authorization', token(t)).send({ providerTitle: 'pro' });
    expect(ok.status).toBe(200);
    expect((await User.findById(t._id).lean()).providerTitle).toBe('pro');
    // Public: on their card for anyone to see
    expect((await request(app).get(`/api/v1/users/${t._id}`)).body.user.providerTitle).toBe('pro');
    const bad = await request(app).put(`/api/v1/users/${t._id}`).set('Authorization', token(t)).send({ providerTitle: 'x' });
    expect(bad.status).toBe(400);

    const c = await dbHandler.createTestUser();
    await request(app).put(`/api/v1/users/${c._id}`).set('Authorization', token(c)).send({ providerTitle: 'pro' });
    expect((await User.findById(c._id).lean()).providerTitle).toBeUndefined();
  });
});

describe('sending', () => {
  const campaign = { roles: ['technician'], kind: 'service' };
  const person = (extra) => ({ role: 'technician', status: 'active', email: 'a@dumuwaks.co.ke', ...extra });

  it('a campaign skips someone who turned email off', () => {
    expect(skipReason(campaign, person({}))).toBeNull();
    expect(skipReason(campaign, person({ contactChannels: { email: false } }))).toBe('email_off');
  });

  it('WhatsApp updates skip someone who turned WhatsApp off', () => {
    const n = { type: 'booking_accepted' };
    expect(shouldSend(n, {})).toBe(true);
    expect(shouldSend(n, { contactChannels: { whatsapp: false } })).toBe(false);
  });
});
