/**
 * Email from the admin dashboard: group outreach and one-to-one email.
 * Mail is faked; the database, the sender's rules and the routes are real.
 */
const mockMail = { sent: [], fails: null };
jest.mock('../src/services/email.service', () => ({
  sendEmail: async (m) => {
    if (mockMail.fails) {
      const e = new Error('down');
      e.mailState = mockMail.fails;
      throw e;
    }
    mockMail.sent.push(m);
    return { success: true, messageId: `m${mockMail.sent.length}` };
  },
  checkMail: async () => 'ok',
  sendVerificationEmail: async () => {},
}));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const speakeasy = require('speakeasy');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const Outreach = require('../src/models/Outreach');
const AdminAudit = require('../src/models/AdminAudit');
const { CampaignSend, CampaignPace } = require('../src/models/CampaignSend');
const runner = require('../src/services/outreachRunner');

const { sent } = mockMail;
const URL = '/api/v1/admin/outreach';
let app;
let admin;
let code;
let preflightError = null;
const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' })}` });
const DRAFT = {
  title: 'January news',
  kind: 'marketing',
  audience: { roles: ['customer', 'technician'] },
  subject: 'What is new at DumuWaks',
  heading: 'New this month',
  body: 'Hi {first name},\n\nWe now cover Ruiru and Juja.\n\n<script>alert(1)</script>',
  button: { label: 'Book a fundi', href: 'https://dumuwaks.co.ke/services' },
};
let n = 0;
const person = (over = {}) =>
  db.createTestUser({ email: `p${++n}@mail.co.ke`, firstName: `P${n}`, notificationPreferences: { email: { marketing: false } }, ...over });
const optedIn = (over = {}) =>
  person({ notificationPreferences: { email: { marketing: true } }, emailMarketingConsent: { givenAt: new Date(0), givenVia: 'settings' }, ...over });

/** 10:00 in Kenya, moving only when the sender sleeps or asks the time. */
function fakeClock() {
  let t = Date.parse('2027-01-11T07:00:00Z');
  return { clock: () => (t += 1000), sleep: async (ms) => { t += ms; } };
}

beforeAll(async () => {
  await db.connect();
  app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  app.set('outreachPreflight', async () => {
    if (preflightError) throw new Error(preflightError);
  });
  app.use(URL, require('../src/routes/outreach.routes'));
});
afterAll(() => db.closeDatabase());
beforeEach(async () => {
  await Promise.all([User, Outreach, AdminAudit, CampaignSend, CampaignPace].map((M) => M.collection.deleteMany({})));
  sent.length = 0;
  mockMail.fails = null;
  preflightError = null;
  admin = await db.createTestAdmin({ email: 'boss@dumuwaks.co.ke', firstName: 'Boss' });
  const secret = speakeasy.generateSecret({ length: 20 }).base32;
  await User.updateOne({ _id: admin._id }, { $set: { twoFactorSecret: secret, twoFactorEnabled: true } });
  code = () => speakeasy.totp({ secret, encoding: 'base32' });
});

const create = async (over = {}) => {
  const res = await request(app).post(URL).set(as(admin)).send({ ...DRAFT, ...over });
  expect(res.status).toBe(201);
  return res.body.data;
};

it('admins only', async () => {
  const care = await db.createTestUser({ role: 'support' });
  expect((await request(app).get(URL).set(as(care))).status).toBe(403);
  expect((await request(app).post(URL).set(as(care)).send(DRAFT)).status).toBe(403);
  expect((await request(app).post(`${URL}/direct/${care._id}`).set(as(care)).send({ subject: 'x', message: 'y' })).status).toBe(403);
});

it('a button may only point at our own site', async () => {
  for (const href of ['https://evil.example/x', 'http://dumuwaks.co.ke/x', 'https://dumuwaks.co.ke.evil.com/', 'javascript:alert(1)']) {
    const res = await request(app).post(URL).set(as(admin)).send({ ...DRAFT, button: { label: 'Go', href } });
    expect(res.status).toBe(400);
  }
  expect(await Outreach.countDocuments()).toBe(0);
});

it('plan: marketing reaches only people who opted in with a proven address, and the preview is escaped', async () => {
  await optedIn();
  await optedIn({ isEmailVerified: false }); // address not proven
  await person(); // never opted in
  await optedIn({ role: 'corporate' }); // not in the chosen groups
  await optedIn({ email: 'x@example.com' }); // test address
  const d = await create();
  const res = await request(app).get(`${URL}/${d._id}/plan`).set(as(admin));
  expect(res.status).toBe(200);
  expect(res.body.data.report).toMatchObject({ total: 1, skipped: { address_not_proven: 1, not_opted_in: 1, other_role: 1, test_address: 1, staff: 1 } });
  const { html, text } = res.body.data.preview;
  expect(html).not.toContain('<script>');
  expect(html).toContain('&lt;script&gt;');
  expect(text).toContain('Hi Amina,');
  expect(html).toContain('https://dumuwaks.co.ke/services');
});

it('a service email reaches every active account in the groups; filters narrow it', async () => {
  await person();
  await person({ isEmailVerified: false });
  await person({ status: 'suspended' });
  const tech = await person({ role: 'technician' });
  await person({ role: 'technician' });
  await User.updateOne({ _id: tech._id }, { $set: { 'kyc.verified': true } });
  const all = await create({ kind: 'service' });
  expect((await request(app).get(`${URL}/${all._id}/plan`).set(as(admin))).body.data.report.total).toBe(4);
  const ids = await create({ kind: 'service', audience: { roles: ['technician'], idCheckedOnly: true } });
  expect((await request(app).get(`${URL}/${ids._id}/plan`).set(as(admin))).body.data.report.total).toBe(1);
  const verified = await create({ kind: 'service', audience: { roles: ['customer', 'technician'], emailVerifiedOnly: true } });
  expect((await request(app).get(`${URL}/${verified._id}/plan`).set(as(admin))).body.data.report.total).toBe(3);
});

it('a test copy goes to the admin only', async () => {
  await optedIn();
  const d = await create();
  const res = await request(app).post(`${URL}/${d._id}/proof`).set(as(admin));
  expect(res.status).toBe(200);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ to: 'boss@dumuwaks.co.ke', subject: '[Test] What is new at DumuWaks' });
  expect(sent[0].text).toContain('Hi Boss,');
});

it('start needs the authenticator code and working mail; then the runner sends, once each, and finishes', async () => {
  const a = await optedIn();
  const b = await optedIn();
  await person();
  const d = await create();

  const bad = await request(app).post(`${URL}/${d._id}/start`).set(as(admin)).send({ totp: code() === '000000' ? '111111' : '000000' });
  expect([bad.status, bad.body.code]).toEqual([403, 'BAD_TOTP']);
  preflightError = 'DNS for dumuwaks.co.ke is not ready: DKIM missing. Nothing sent.';
  const notReady = await request(app).post(`${URL}/${d._id}/start`).set(as(admin)).send({ totp: code() });
  expect([notReady.status, notReady.body.code]).toEqual([503, 'MAIL_NOT_READY']);
  expect((await Outreach.findById(d._id)).status).toBe('draft');

  preflightError = null;
  const ok = await request(app).post(`${URL}/${d._id}/start`).set(as(admin)).send({ totp: code() });
  expect(ok.status).toBe(200);
  expect(ok.body.message).toContain('Sending to 2 people');
  expect((await request(app).patch(`${URL}/${d._id}`).set(as(admin)).send({ subject: 'Changed' })).status).toBe(409);

  await runner.tick(fakeClock());
  expect(sent.map((m) => m.to).sort()).toEqual([a.email, b.email].sort());
  expect(sent[0].headers['List-Unsubscribe']).toBeTruthy();
  await runner.tick(fakeClock());
  expect(sent).toHaveLength(2); // nobody twice
  expect((await Outreach.findById(d._id)).status).toBe('done');
  expect(await runner.progress(d)).toMatchObject({ sent: 2 });
  const actions = (await AdminAudit.find().lean()).map((r) => `${r.action}:${r.result}`);
  expect(actions).toEqual(expect.arrayContaining(['outreach.start:refused', 'outreach.start:ok']));
});

it('the runner keeps to the sending hours', async () => {
  await optedIn();
  const d = await create();
  await Outreach.updateOne({ _id: d._id }, { $set: { status: 'sending' } });
  let t = Date.parse('2027-01-11T17:00:00Z'); // 20:00 in Kenya
  await runner.tick({ clock: () => t, sleep: async (ms) => { t += ms; } });
  expect(sent).toHaveLength(0);
  expect((await Outreach.findById(d._id)).status).toBe('sending');
});

it('pause, cancel and delete only from the right states', async () => {
  const d = await create();
  expect((await request(app).post(`${URL}/${d._id}/pause`).set(as(admin))).status).toBe(409);
  const e = await create();
  expect((await request(app).post(`${URL}/${e._id}/cancel`).set(as(admin))).status).toBe(200);
  expect((await request(app).delete(`${URL}/${e._id}`).set(as(admin))).status).toBe(409);
  expect((await request(app).delete(`${URL}/${d._id}`).set(as(admin))).status).toBe(200);
});

describe('one email to one person', () => {
  it('sends to that person, escaped, with a reply address, and records who sent it', async () => {
    const p = await person({ isEmailVerified: false }); // no marketing consent needed: it is about their account
    const res = await request(app)
      .post(`${URL}/direct/${p._id}`)
      .set(as(admin))
      .send({ subject: 'Your ID check', message: 'Hello,\n\nPlease send a clearer photo. <b>Thanks</b>' });
    expect(res.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: p.email, subject: 'Your ID check', replyTo: 'support@dumuwaks.co.ke' });
    expect(sent[0].html).not.toContain('<b>Thanks</b>');
    expect(sent[0].meta).toMatchObject({ kind: 'direct' });
    expect(await AdminAudit.findOne({ action: 'email.direct' }).lean()).toMatchObject({ result: 'ok', target: p._id });
  });

  it('says so when the mail server refuses', async () => {
    const p = await person();
    mockMail.fails = 'auth_failed';
    const res = await request(app).post(`${URL}/direct/${p._id}`).set(as(admin)).send({ subject: 'x', message: 'y' });
    expect(res.status).toBe(502);
    expect(await AdminAudit.findOne({ action: 'email.direct' }).lean()).toMatchObject({ result: 'failed', code: 'auth_failed' });
  });
});
