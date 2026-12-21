/**
 * Campaign email: consent, no duplicates, pace, wording, and the unsubscribe
 * page. The rules here protect real people's inboxes.
 */

const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const dbHandler = require('./utils/dbHandler');
const User = require('../src/models/User');
const { CampaignSend, CampaignPace } = require('../src/models/CampaignSend');
const { CAMPAIGNS, seasonLine } = require('../src/services/email/campaigns');
const consent = require('../src/services/email/consent');
const sender = require('../src/services/email/campaignSender');
const { parseArgs, assertCanSend } = require('../src/scripts/send-campaign');

const NOON = Date.UTC(2026, 11, 22, 9, 0, 0); // 12:00 in Kenya
let seq = 0;

/** Raw inserts: password hashing is slow and not what these tests are about. */
async function person(over = {}) {
  const n = ++seq;
  const doc = {
    firstName: 'Amina', lastName: 'Otieno', email: `person${n}@mail.co.ke`, phoneNumber: `+2547110${String(n).padStart(5, '0')}`,
    role: 'customer', status: 'active', isEmailVerified: true, createdAt: new Date(1000 + n), ...over,
  };
  const { insertedId } = await User.collection.insertOne(doc);
  return { ...doc, _id: insertedId };
}
const optedIn = (over) => person({ notificationPreferences: { email: { marketing: true } }, emailMarketingConsent: { givenAt: new Date(0), givenVia: 'settings' }, ...over });

/** A clock that only moves when the sender sleeps. */
function fakeTime(start = NOON) {
  let t = start;
  return { clock: () => t, sleep: async (ms) => { t += ms; }, advance: (ms) => { t += ms; } };
}
const okSend = () => jest.fn(async () => ({ success: true, messageId: '<m@test>' }));
const mailError = (mailState, code) => Object.assign(new Error('x'), { mailState, code });

beforeAll(async () => {
  await dbHandler.connect();
  await CampaignSend.createIndexes();
});
afterAll(async () => dbHandler.closeDatabase());
beforeEach(async () => {
  await Promise.all([User.collection.deleteMany({}), CampaignSend.deleteMany({}), CampaignPace.deleteMany({})]);
  delete process.env.CUSTOMER_LAUNCH;
});

describe('who gets what', () => {
  it('service mail goes to active customers and technicians, and names each skip reason', async () => {
    await person();
    await person({ isEmailVerified: false });
    await person({ role: 'technician' });
    await person({ role: 'technician', isEmailVerified: false });
    await person({ role: 'admin' });
    await person({ role: 'support' });
    await person({ role: 'employee' });
    await person({ status: 'suspended' });
    await person({ status: undefined });
    await person({ deletedAt: new Date() });
    await person({ email: 'a@example.com' });
    await person({ email: 'b@sub.example.org' });
    await person({ email: 'c@shop.test' });
    const { report } = await sender.plan('account-works');
    expect(report.toSend).toEqual({ 'customer-verified': 1, 'customer-unverified': 1, 'technician-verified': 1, 'technician-unverified': 1 });
    expect(report.skipped).toEqual({ staff: 3, inactive: 3, test_address: 3 });
    expect(JSON.stringify(report)).not.toContain('@');
  });

  it('does not mistake a real address for a test one', () => {
    for (const email of ['a@gmail.com', 'example@gmail.com', 'a@myexample.com', 'a@contest.co.ke']) {
      expect(sender.skipReason(CAMPAIGNS['account-works'], { role: 'customer', status: 'active', email })).toBeNull();
    }
  });

  it('marketing goes only to people who opted in, of the right role, at a proven address', async () => {
    await optedIn({ role: 'technician' });
    await person({ role: 'technician' });
    await person({ role: 'technician', notificationPreferences: { email: { marketing: 'true' } } });
    await optedIn({ role: 'customer' });
    await optedIn({ role: 'technician', isEmailVerified: false, emailMarketingConsent: { givenVia: 'register' } });
    await optedIn({ role: 'technician', isEmailVerified: false, emailMarketingConsent: { givenVia: 'email_link' } });
    const { report } = await sender.plan('fundi-january');
    expect(report.total).toBe(2);
    expect(report.skipped).toEqual({ not_opted_in: 2, other_role: 1, address_not_proven: 1 });
  });
});

describe('the consent gate', () => {
  it('refuses marketing to someone who did not opt in, whatever the caller passes', async () => {
    const u = await person({ role: 'technician' });
    const sendEmail = okSend();
    await expect(sender.sendToAccount('fundi-january', u._id, { sendEmail, now: NOON, force: true, override: true })).rejects.toThrow('not_opted_in');
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('skips someone who opts out while the run waits for its next slot', async () => {
    await optedIn({ role: 'technician' });
    const second = await optedIn({ role: 'technician' });
    const time = fakeTime();
    const sendEmail = okSend();
    const out = await sender.runCampaign('fundi-january', {
      limit: 10, sendEmail, clock: time.clock,
      sleep: async (ms) => { time.advance(ms); await consent.setMarketingConsent(second._id, false, 'email_link'); },
    });
    expect(out).toMatchObject({ sent: 1, skipped: 1 });
    expect(await CampaignSend.countDocuments({ user: second._id })).toBe(0);
  });

  it('customer-launch refuses unless CUSTOMER_LAUNCH=true', async () => {
    await optedIn();
    const sendEmail = okSend();
    await expect(sender.runCampaign('customer-launch', { limit: 1, sendEmail, ...fakeTime() })).rejects.toThrow('CUSTOMER_LAUNCH');
    process.env.CUSTOMER_LAUNCH = 'yes';
    await expect(sender.runCampaign('customer-launch', { limit: 1, sendEmail, ...fakeTime() })).rejects.toThrow('CUSTOMER_LAUNCH');
    expect(sendEmail).not.toHaveBeenCalled();
    process.env.CUSTOMER_LAUNCH = 'true';
    expect((await sender.runCampaign('customer-launch', { limit: 1, sendEmail, ...fakeTime() })).sent).toBe(1);
  });
});

describe('sending', () => {
  it('two runs at once never mail the same person twice', async () => {
    const people = [];
    for (let i = 0; i < 12; i++) people.push(await person());
    const sendEmail = okSend();
    const time = fakeTime();
    const opts = { limit: 50, sendEmail, clock: time.clock, sleep: time.sleep };
    const [a, b] = await Promise.all([sender.runCampaign('account-works', opts), sender.runCampaign('account-works', opts)]);
    expect(a.sent + b.sent).toBe(12);
    const to = sendEmail.mock.calls.map(([m]) => m.to);
    expect(new Set(to).size).toBe(to.length);
    expect(to.sort()).toEqual(people.map((p) => p.email).sort());
    expect(await CampaignSend.countDocuments({ status: 'sent' })).toBe(12);
    // and a third run finds nobody
    expect((await sender.runCampaign('account-works', opts)).sent).toBe(0);
  });

  it('keeps 20 seconds between mails', async () => {
    for (let i = 0; i < 4; i++) await person();
    const time = fakeTime();
    const at = [];
    await sender.runCampaign('account-works', { limit: 4, sendEmail: async () => { at.push(time.clock()); return {}; }, clock: time.clock, sleep: time.sleep });
    expect(at.slice(1).map((t, i) => t - at[i])).toEqual([20000, 20000, 20000]);
  });

  it('stops at 40 a day across campaigns and runs, then goes on the next day', async () => {
    for (let i = 0; i < 43; i++) await person();
    const time = fakeTime();
    const sendEmail = okSend();
    const opts = { limit: 100, sendEmail, clock: time.clock, sleep: time.sleep };
    const [a, b] = await Promise.all([sender.runCampaign('account-works', opts), sender.runCampaign('account-works', opts)]);
    expect(a.sent + b.sent).toBe(40);
    expect([a.stopped, b.stopped]).toContain('daily_cap');
    expect(await CampaignSend.countDocuments({ status: 'claimed' })).toBe(0); // nobody is lost to the cap
    time.advance(24 * 60 * 60 * 1000);
    expect((await sender.runCampaign('account-works', { ...opts, clock: () => NOON + 24 * 60 * 60 * 1000 + (time.clock() - NOON) })).sent).toBe(3);
  });

  it.each([
    ['07:59', Date.UTC(2026, 11, 22, 4, 59), 0], ['08:00', Date.UTC(2026, 11, 22, 5, 0), 1],
    ['17:59', Date.UTC(2026, 11, 22, 14, 59), 1], ['18:00', Date.UTC(2026, 11, 22, 15, 0), 0],
  ])('at %s Kenyan time sends %#', async (_label, start, sent) => {
    await person();
    const out = await sender.runCampaign('account-works', { limit: 1, sendEmail: okSend(), ...fakeTime(start) });
    expect(out.sent).toBe(sent);
    if (!sent) {
      expect(out.stopped).toBe('outside_hours');
      expect(await CampaignSend.countDocuments({})).toBe(0);
    }
  });

  it('honours --limit', async () => {
    for (let i = 0; i < 3; i++) await person();
    expect(await sender.runCampaign('account-works', { limit: 2, sendEmail: okSend(), ...fakeTime() })).toMatchObject({ sent: 2, stopped: 'limit' });
  });

  it('stops after 3 failures in a row, and a success resets the count', async () => {
    for (let i = 0; i < 9; i++) await person();
    const bad = () => Promise.reject(mailError('auth_failed', 'EAUTH'));
    const sendEmail = jest.fn().mockImplementationOnce(bad).mockImplementationOnce(bad).mockImplementationOnce(async () => ({})).mockImplementation(bad);
    const out = await sender.runCampaign('account-works', { limit: 9, sendEmail, ...fakeTime() });
    expect(out).toMatchObject({ sent: 1, refused: 5, stopped: '3_failures_in_a_row' });
  });

  it('a refused mail can be tried again on request; one that may have arrived cannot', async () => {
    await person();
    await person();
    const sendEmail = jest.fn()
      .mockRejectedValueOnce(mailError('unreachable', 'ECONNREFUSED'))
      .mockRejectedValueOnce(mailError('unreachable', 'ETIMEDOUT'))
      .mockResolvedValue({});
    const time = fakeTime();
    const opts = { limit: 5, sendEmail, clock: time.clock, sleep: time.sleep };
    expect(await sender.runCampaign('account-works', opts)).toMatchObject({ refused: 1, unknown: 1 });
    expect((await sender.runCampaign('account-works', opts)).sent).toBe(0);
    expect((await sender.runCampaign('account-works', { ...opts, retryRefused: true })).sent).toBe(1);
    expect(await CampaignSend.countDocuments({ status: 'unknown' })).toBe(1);
  });

  it('an unverified person gets a link that works, stored hashed', async () => {
    const u = await person({ isEmailVerified: false });
    const sendEmail = okSend();
    await sender.runCampaign('account-works', { limit: 1, sendEmail, ...fakeTime() });
    const token = /verify-email\/([a-f0-9]{64})/.exec(sendEmail.mock.calls[0][0].text)[1];
    const saved = await User.collection.findOne({ _id: u._id });
    expect(saved.emailVerificationToken).toBe(require('crypto').createHash('sha256').update(token).digest('hex'));
    expect(saved.emailVerificationExpires.getTime()).toBe(NOON + 24 * 60 * 60 * 1000);
    expect(saved.emailVerificationSentAt).toEqual(new Date(NOON));
  });
});

describe('every message', () => {
  const versions = () => {
    const all = [];
    for (const [id, c] of Object.entries(CAMPAIGNS)) {
      for (const role of c.roles) for (const isEmailVerified of [true, false]) {
        for (const now of [Date.UTC(2026, 11, 22), Date.UTC(2027, 0, 4), Date.UTC(2027, 1, 1)]) {
          all.push([id, c.version({ role, isEmailVerified }), c.render({ firstName: '<b>Amina</b>', role, isEmailVerified }, { now, prefsHref: 'https://dumuwaks.co.ke/api/v1/email/preferences/x.y', verifyToken: 'tok' })]);
        }
      }
    }
    return all;
  };

  it('has a plain-text part, a visible unsubscribe link, and no claim that is not true yet', () => {
    for (const [, , m] of versions()) {
      expect(m.text.length).toBeGreaterThan(200);
      expect(m.text).not.toMatch(/<(p|a|table|td|br|div|h1|ol|li)[\s>]/i);
      expect(m.html).not.toContain('<b>Amina</b>');
      for (const part of [m.html, m.text]) {
        expect(part).toContain('preferences/x.y');
        expect(part).toMatch(/Unsubscribe/);
        expect(part).not.toMatch(/verified (technician|fundi)|vetted|\brated\b|escrow|money[- ]back/i);
      }
    }
  });

  it('account-works makes no offer, and only unverified people get a verify link', () => {
    for (const [id, version, m] of versions().filter(([i]) => i === 'account-works')) {
      expect(id).toBe('account-works');
      expect(m.text).not.toMatch(/KES|free|discount|offer|% off/i);
      expect(m.text.includes('/verify-email/tok')).toBe(version.endsWith('unverified'));
    }
  });

  it('links only to pages the app has', () => {
    const routes = fs.readFileSync(path.join(__dirname, '../../frontend/src/App.tsx'), 'utf8');
    const seen = new Set();
    for (const [, , m] of versions()) for (const [, p] of m.text.matchAll(/https:\/\/dumuwaks\.co\.ke\/([a-z-]+)/g)) seen.add(p);
    seen.delete('api');
    expect(seen.size).toBeGreaterThan(3);
    for (const p of seen) expect(routes).toMatch(new RegExp(`path="/?${p}["/]`));
  });

  it('carries the one-click headers', async () => {
    const u = await person();
    const sendEmail = okSend();
    await sender.runCampaign('account-works', { limit: 1, sendEmail, ...fakeTime() });
    expect(sendEmail.mock.calls[0][0].headers).toEqual({
      'List-Unsubscribe': `<${consent.preferencesUrl(u._id)}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    expect(sendEmail.mock.calls[0][0].meta).toMatchObject({ kind: 'campaign_service', campaign: 'account-works' });
  });

  it.each([
    ['2026-11-30T20:59Z', null], ['2026-11-30T21:00Z', /Christmas/],
    ['2026-12-26T20:59Z', /Christmas/], ['2026-12-26T21:00Z', /New Year/],
    ['2026-12-31T21:00Z', /New Year/], ['2027-01-10T20:59Z', /New Year/], ['2027-01-10T21:00Z', null], ['2027-06-01T00:00Z', null],
  ])('season line at %s', (iso, expected) => {
    const line = seasonLine(new Date(iso));
    if (expected) expect(line).toMatch(expected);
    else expect(line).toBeNull();
  });
});

describe('proof', () => {
  it('sends every version once to the one address and skips a blocked campaign', async () => {
    const sendEmail = okSend();
    const out = await sender.sendProof('director@mail.co.ke', { sendEmail, now: NOON });
    expect(out.filter((r) => r.sent).map((r) => r.version)).toEqual(['customer-verified', 'customer-unverified', 'technician-verified', 'technician-unverified', 'technician']);
    expect(out.find((r) => r.campaign === 'customer-launch').skipped).toMatch('CUSTOMER_LAUNCH');
    expect(new Set(sendEmail.mock.calls.map(([m]) => m.to))).toEqual(new Set(['director@mail.co.ke']));
    expect(await CampaignSend.countDocuments({})).toBe(0);
  });
});

describe('the script', () => {
  it('is dry unless told otherwise, and --apply needs a campaign and a limit', () => {
    expect(parseArgs([])).toMatchObject({ apply: false, proof: null });
    for (const bad of [['--apply'], ['--apply', '--campaign', 'account-works'], ['--apply', '--campaign', 'account-works', '--limit', '0'],
      ['--campaign', 'nope'], ['--campaign', 'constructor'], ['--proof'], ['--proof', 'a@b.c,d@e.f'], ['--apply', '--proof', 'a@b.co', '--campaign', 'account-works', '--limit', '1'], ['--force']]) {
      expect(() => parseArgs(bad)).toThrow();
    }
  });

  it('refuses to send unless SPF, DKIM, DMARC and the login are all good', async () => {
    const env = { EMAIL_FROM: 'noreply@dumuwaks.co.ke' };
    const ok = { spf: { verdict: 'ok' }, dkim: { verdict: 'ok' }, dmarc: { verdict: 'ok' } };
    const gate = (dns, state = 'ok') => assertCanSend({ env, checkMailDns: async () => ({ ...ok, ...dns }), checkMail: async () => state });
    await expect(gate({})).resolves.toBeUndefined();
    for (const k of ['spf', 'dkim', 'dmarc']) for (const verdict of ['missing', 'wrong', 'error']) {
      await expect(gate({ [k]: { verdict } })).rejects.toThrow(`${k.toUpperCase()} ${verdict}`);
    }
    await expect(gate({}, 'auth_failed')).rejects.toThrow('auth_failed');
  });
});

describe('the preferences link', () => {
  let app;
  const url = (id) => `/api/v1/email/preferences/${consent.preferencesToken(id)}`;
  const read = (id) => User.collection.findOne({ _id: id });
  beforeAll(() => {
    app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use('/api/v1/email', require('../src/routes/emailPreferences.routes'));
  });

  it('GET shows the choice, changes nothing and names nobody', async () => {
    const u = await optedIn();
    const before = await read(u._id);
    const res = await request(app).get(url(u._id));
    expect(res.status).toBe(200);
    expect(res.text).toContain('You are getting news');
    expect(res.text).not.toContain(u.email);
    expect(res.text).not.toContain('Amina');
    // the browser must send a real Origin with the form, or CORS refuses it
    expect(res.headers['referrer-policy']).toBe('same-origin');
    await request(app).head(url(u._id));
    expect(await read(u._id)).toEqual(before);
  });

  it('POST opts in and out, and records when and where', async () => {
    const u = await person();
    expect((await request(app).post(url(u._id)).type('form').send({ choice: 'in' })).status).toBe(200);
    let saved = await read(u._id);
    expect(saved.notificationPreferences.email.marketing).toBe(true);
    expect(saved.emailMarketingConsent).toMatchObject({ givenVia: 'email_link', givenAt: expect.any(Date) });
    await request(app).post(url(u._id)).type('form').send({ choice: 'out' });
    saved = await read(u._id);
    expect(saved.notificationPreferences.email.marketing).toBe(false);
    expect(saved.emailMarketingConsent).toMatchObject({ givenVia: 'email_link', withdrawnVia: 'email_link' });
  });

  it('a one-click request, or one with no choice, opts out', async () => {
    for (const body of ['List-Unsubscribe=One-Click', '', 'choice=in&List-Unsubscribe=One-Click']) {
      const u = await optedIn();
      expect((await request(app).post(url(u._id)).type('form').send(body)).status).toBe(200);
      expect((await read(u._id)).notificationPreferences.email.marketing).toBe(false);
    }
  });

  it('refuses an altered token and changes nobody', async () => {
    const a = await optedIn();
    const b = await optedIn();
    const [, sig] = consent.preferencesToken(a._id).split('.');
    const flipped = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
    for (const token of [`${b._id}.${sig}`, `${a._id}.${flipped}`, `${a._id}.`, String(a._id), 'x', `${a._id}.${sig}x`]) {
      expect((await request(app).get(`/api/v1/email/preferences/${token}`)).status).toBe(404);
      expect((await request(app).post(`/api/v1/email/preferences/${token}`).type('form').send({ choice: 'out' })).status).toBe(404);
    }
    for (const u of [a, b]) expect((await read(u._id)).notificationPreferences.email.marketing).toBe(true);
  });

  it('a login token is not a preferences token', () => {
    const jwt = require('jsonwebtoken').sign({ id: String(new mongoose.Types.ObjectId()) }, process.env.JWT_SECRET);
    expect(consent.readPreferencesToken(jwt)).toBeNull();
  });
});

describe('consent at sign-up and in settings', () => {
  let app;
  beforeAll(() => {
    app = express();
    app.set('trust proxy', true);
    app.use(express.json());
    app.use('/api/v1/auth', require('../src/routes/auth.routes'));
    app.use('/api/v1/notifications', require('../src/routes/notification.routes'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  const signUp = (extra, n) =>
    request(app).post('/api/v1/auth/register').set('X-Forwarded-For', `10.8.0.${n}`)
      .send({ firstName: 'Amina', lastName: 'Otieno', email: `join${n}@mail.co.ke`, phoneNumber: `+25471300000${n}`, password: 'SecurePass123!', ...extra });

  it('is off unless the box was ticked', async () => {
    expect((await signUp({}, 1)).status).toBe(201);
    expect((await signUp({ marketingOptIn: false }, 2)).status).toBe(201);
    expect((await signUp({ marketingOptIn: 'true' }, 3)).status).toBe(400);
    for (const n of [1, 2]) {
      const u = await User.collection.findOne({ email: `join${n}@mail.co.ke` });
      expect(u.notificationPreferences.email.marketing).toBe(false);
      expect(u.emailMarketingConsent?.givenAt).toBeUndefined();
    }
    expect((await signUp({ marketingOptIn: true }, 4)).status).toBe(201);
    const yes = await User.collection.findOne({ email: 'join4@mail.co.ke' });
    expect(yes.notificationPreferences.email.marketing).toBe(true);
    expect(yes.emailMarketingConsent).toMatchObject({ givenVia: 'register', givenAt: expect.any(Date) });
  });

  it('can be changed in settings', async () => {
    const u = await person();
    const auth = { Authorization: `Bearer ${dbHandler.generateTestToken(u._id)}` };
    const put = (body) => request(app).put('/api/v1/notifications/preferences').set(auth).send(body);
    expect((await put({ emailMarketing: 'yes' })).status).toBe(400);
    expect((await put({ emailMarketing: true })).body.preferences.emailMarketing).toBe(true);
    expect((await request(app).get('/api/v1/notifications/preferences').set(auth)).body.preferences.emailMarketing).toBe(true);
    // changing something else leaves it alone
    await put({ whatsappNotifications: false });
    const saved = await User.collection.findOne({ _id: u._id });
    expect(saved.notificationPreferences.email.marketing).toBe(true);
    expect(saved.emailMarketingConsent.givenVia).toBe('settings');
    expect((await put({ emailMarketing: false })).body.preferences.emailMarketing).toBe(false);
  });
});
