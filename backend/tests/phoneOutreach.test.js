/**
 * WhatsApp and SMS campaigns from the admin dashboard. The 0799 line and the
 * SMS provider are fakes that record what would leave; the database, the
 * rules and the routes are real.
 */
jest.mock('../src/services/email.service', () => ({ sendEmail: async () => ({ success: true }), checkMail: async () => 'ok', sendVerificationEmail: async () => {} }));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const speakeasy = require('speakeasy');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const Outreach = require('../src/models/Outreach');
const AdminAudit = require('../src/models/AdminAudit');
const { CampaignSend } = require('../src/models/CampaignSend');
const line = require('../src/services/outreach/lineCampaigns');
const smsProvider = require('../src/services/sms/provider');
const smsCampaign = require('../src/services/outreach/smsCampaign');
const runner = require('../src/services/outreachRunner');

const URL = '/api/v1/admin/outreach';
let app;
let admin;
let code;
let calls;
let lineReply;
let texts;
const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' })}` });
const WA = {
  title: 'Finish your profile',
  kind: 'service',
  channel: 'whatsapp',
  audience: { roles: ['technician'] },
  body: 'Hi {first name}, finish your profile so customers near you can find you: https://dumuwaks.co.ke/join',
};
let n = 0;
const provider = (over = {}) => db.createTestUser({ role: 'technician', firstName: `Pro${++n}`, email: `pro${n}@mail.co.ke`, phoneNumber: `07120000${String(n).padStart(2, '0')}`, ...over });
const ten = new Date('2027-01-11T07:00:00Z'); // 10:00 in Kenya

beforeAll(async () => {
  await db.connect();
  app = express();
  app.use(express.json());
  app.use(URL, require('../src/routes/outreach.routes'));
});
afterAll(async () => {
  line._setTransport(null);
  smsProvider._setProvider(null);
  delete process.env.EMEN_LINE_CAMPAIGN_TOKEN;
  delete process.env.SMS_OPT_OUT_TEXT;
  await db.closeDatabase();
});
beforeEach(async () => {
  await Promise.all([User, Outreach, AdminAudit, CampaignSend].map((M) => M.collection.deleteMany({})));
  process.env.EMEN_LINE_CAMPAIGN_TOKEN = 'svc_test-token-not-real';
  calls = [];
  texts = [];
  lineReply = (method, path) => {
    if (path === '/preview') return { eligible: 1, total: 2, excluded: [{ reason: 'cold', count: 1, why: 'They have not written to us recently.' }] };
    if (path === '/') return { status: 'sending', counts: { sent: 0, skipped: 0, failed: 0 }, leftOut: { cold: 1 } };
    if (/\/pause$/.test(path)) return { status: 'paused' };
    return { status: 'sending', counts: { sent: 1, skipped: 1, failed: 0 }, skipped: [] };
  };
  line._setTransport(async (method, href, body) => {
    calls.push({ method, path: href.replace(/^.*\/api\/outbound\/campaigns/, ''), body });
    return { status: 200, data: { success: true, data: lineReply(method, href.replace(/^.*\/api\/outbound\/campaigns/, ''), body) } };
  });
  smsProvider._setProvider(null);
  delete process.env.SMS_OPT_OUT_TEXT;
  n = 0;
  admin = await db.createTestAdmin({ email: 'boss@dumuwaks.co.ke', firstName: 'Boss' });
  const secret = speakeasy.generateSecret({ length: 20 }).base32;
  await User.updateOne({ _id: admin._id }, { $set: { twoFactorSecret: secret, twoFactorEnabled: true } });
  code = () => speakeasy.totp({ secret, encoding: 'base32' });
});

const create = async (over = {}) => {
  const res = await request(app).post(URL).set(as(admin)).send({ ...WA, ...over });
  expect(res.status).toBe(201);
  return res.body.data;
};

describe('what a WhatsApp or SMS campaign may say', () => {
  it('needs no subject or heading, and says what is wrong with the text', async () => {
    const d = await create();
    expect(d.channel).toBe('whatsapp');
    expect(d.problem).toBeNull();
    const cases = [
      [{ kind: 'marketing' }, /service messages only/],
      [{ body: 'x'.repeat(1001) }, /under 1000/],
      [{ body: 'See https://bit.ly/x' }, /dumuwaks\.co\.ke/],
      [{ body: 'Hi {last_item}' }, /only \{first name\}/],
      [{ channel: 'sms', body: 'x'.repeat(301) }, /under 300/],
    ];
    for (const [over, re] of cases) expect((await create(over)).problem).toMatch(re);
  });

  it('email still needs its subject and heading', async () => {
    const res = await request(app).post(URL).set(as(admin)).send({ ...WA, channel: 'email' });
    expect(res.status).toBe(400);
  });
});

describe('WhatsApp, through the 0799 line', () => {
  it('the preview counts here and asks the line, with numbers but never back to the browser', async () => {
    await provider({ contactChannels: { whatsapp: true } });
    await provider({ contactChannels: { whatsapp: false } });
    const noPhone = await provider();
    await User.collection.updateOne({ _id: noPhone._id }, { $unset: { phoneNumber: 1 } });
    await provider({ phoneNumber: '0799954672' }); // our own line
    await db.createTestUser({ role: 'customer', phoneNumber: '0712999999' });
    const d = await create();
    const res = await request(app).get(`${URL}/${d._id}/plan`).set(as(admin));
    expect(res.status).toBe(200);
    expect(res.body.data.report.total).toBe(1);
    expect(res.body.data.report.skipped).toEqual({ whatsapp_off: 1, no_phone: 1, our_number: 1 }); // customers are not looked at
    expect(res.body.data.line.eligible).toBe(1);
    expect(res.body.data.preview.text).toMatch(/^\*DumuWaks\*\nHi Amina, finish your profile[\s\S]*Reply STOP to stop these messages\.$/);
    expect(JSON.stringify(res.body)).not.toMatch(/2547120000/);
    expect(calls[0].body.people).toEqual([{ phone: '254712000001', name: 'Pro1', role: 'provider', whatsappOptIn: true }]);
  });

  it('only an explicit choice counts as opting in; unchosen people go to the line to check', async () => {
    await provider();
    const d = await create();
    await request(app).get(`${URL}/${d._id}/plan`).set(as(admin));
    expect(calls[0].body.people[0].whatsappOptIn).toBe(false);
  });

  it('start needs the authenticator, hands the line the text with {name}, and records the line\'s answer', async () => {
    await provider({ contactChannels: { whatsapp: true } });
    const d = await create();
    expect((await request(app).post(`${URL}/${d._id}/start`).set(as(admin)).send({ totp: '000000' })).status).toBe(403);
    const res = await request(app).post(`${URL}/${d._id}/start`).set(as(admin)).send({ totp: code() });
    expect(res.status).toBe(200);
    expect(res.body.message).toMatch(/0799 line for 1 people/);
    const start = calls.find((c) => c.path === '/' && c.method === 'POST');
    expect(start.body).toMatchObject({ brand: 'dumuwaks', key: `outreach-${d._id}`, name: 'Finish your profile', by: 'Boss' });
    expect(start.body.body).toMatch(/^Hi \{name\}, finish/);
    const saved = await Outreach.findById(d._id).lean();
    expect(saved.status).toBe('sending');
    expect(saved.line).toMatchObject({ key: `outreach-${d._id}`, status: 'sending', leftOut: { cold: 1 } });
    const a = await AdminAudit.findOne({ action: 'outreach.start', result: 'ok' }).lean();
    expect(a.detail).toMatchObject({ channel: 'whatsapp', people: 1 });
  });

  it('says plainly when the line is not connected, and sends nothing', async () => {
    delete process.env.EMEN_LINE_CAMPAIGN_TOKEN;
    await provider({ contactChannels: { whatsapp: true } });
    const d = await create();
    expect(d.channelDown).toMatch(/not connected/);
    const res = await request(app).post(`${URL}/${d._id}/start`).set(as(admin)).send({ totp: code() });
    expect(res.status).toBe(503);
    expect(calls).toHaveLength(0);
    expect((await Outreach.findById(d._id)).status).toBe('draft');
  });

  it('a refusal from the line is shown and nothing changes here', async () => {
    await provider({ contactChannels: { whatsapp: true } });
    line._setTransport(async () => ({ status: 400, data: { success: false, message: 'Links may only go to the DumuWaks site.' } }));
    const d = await create();
    const res = await request(app).post(`${URL}/${d._id}/start`).set(as(admin)).send({ totp: code() });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/0799 line refused: Links may only/);
    expect((await Outreach.findById(d._id)).status).toBe('draft');
  });

  it('the runner copies the line\'s progress, and finishes or pauses with it', async () => {
    await provider({ contactChannels: { whatsapp: true } });
    const d = await create();
    await request(app).post(`${URL}/${d._id}/start`).set(as(admin)).send({ totp: code() });
    await runner.refreshLine();
    expect((await Outreach.findById(d._id).lean()).line.counts.sent).toBe(1);
    lineReply = () => ({ status: 'paused', pausedReason: 'deliveries stopped arriving', counts: { sent: 3, skipped: 0, failed: 0 } });
    await runner.refreshLine();
    const p = await Outreach.findById(d._id).lean();
    expect(p.status).toBe('paused');
    expect(p.stoppedReason).toMatch(/0799 paused it: deliveries stopped/);
    const again = await request(app).post(`${URL}/${d._id}/start`).set(as(admin)).send({ totp: code() });
    expect(again.status).toBe(409);
  });

  it('pausing here pauses the line first', async () => {
    await provider({ contactChannels: { whatsapp: true } });
    const d = await create();
    await request(app).post(`${URL}/${d._id}/start`).set(as(admin)).send({ totp: code() });
    const res = await request(app).post(`${URL}/${d._id}/pause`).set(as(admin));
    expect(res.status).toBe(200);
    expect(calls.some((c) => c.path === `/dumuwaks/outreach-${d._id}/pause`)).toBe(true);
    expect((await Outreach.findById(d._id)).status).toBe('paused');
  });

  it('the email runner leaves WhatsApp and SMS alone', async () => {
    await provider({ contactChannels: { whatsapp: true } });
    const d = await create();
    await request(app).post(`${URL}/${d._id}/start`).set(as(admin)).send({ totp: code() });
    await runner.tick({ clock: () => ten.getTime(), sleep: async () => {} });
    expect(await CampaignSend.countDocuments({})).toBe(0);
  });

  it('there is no test send on a phone channel', async () => {
    const d = await create();
    expect((await request(app).post(`${URL}/${d._id}/proof`).set(as(admin))).status).toBe(400);
  });
});

describe('SMS, behind the provider interface', () => {
  const fake = (fail = () => false) => ({
    name: 'fake',
    configured: () => true,
    send: async (to, text) => {
      if (fail(to)) throw new Error('provider refused (401)');
      texts.push({ to, text });
      return { id: `S${texts.length}` };
    },
  });

  it('is off until a provider and its opt-out text are set', async () => {
    await provider({ contactChannels: { sms: true } });
    const d = await create({ channel: 'sms', body: 'Hi {first name}, finish your profile: https://dumuwaks.co.ke/join' });
    expect(d.channelDown).toMatch(/not connected/);
    expect((await request(app).post(`${URL}/${d._id}/start`).set(as(admin)).send({ totp: code() })).status).toBe(503);
    smsProvider._setProvider(fake());
    expect((await request(app).get(URL).set(as(admin))).body.data[0].channelDown).toMatch(/opt-out/);
  });

  it('sends once per person, says who it is from and how to stop, inside the hours', async () => {
    smsProvider._setProvider(fake());
    process.env.SMS_OPT_OUT_TEXT = 'STOP? Dial *456*9*5#';
    await provider();
    await provider({ contactChannels: { sms: false } });
    await provider();
    const d = await create({ channel: 'sms', body: 'Hi {first name}, finish your profile: https://dumuwaks.co.ke/join' });
    const res = await request(app).post(`${URL}/${d._id}/start`).set(as(admin)).send({ totp: code() });
    expect(res.status).toBe(200);
    expect((await smsCampaign.tick({ now: new Date('2027-01-11T19:00:00Z'), sleep: async () => {} }))[0]).toEqual({ waited: 'outside_hours' });
    expect(texts).toHaveLength(0);
    await smsCampaign.tick({ now: ten, sleep: async () => {} });
    expect(texts.map((t) => t.to).sort()).toEqual(['+254712000001', '+254712000003']);
    expect(texts[0].text).toMatch(/^DumuWaks: Hi Pro\d, finish your profile: https:\/\/dumuwaks\.co\.ke\/join\nSTOP\? Dial \*456\*9\*5#$/);
    await smsCampaign.tick({ now: ten, sleep: async () => {} });
    expect(texts).toHaveLength(2);
    expect((await Outreach.findById(d._id)).status).toBe('done');
  });

  it('pauses after three failures in a row and never resends', async () => {
    smsProvider._setProvider(fake(() => true));
    process.env.SMS_OPT_OUT_TEXT = 'STOP? Dial *456*9*5#';
    for (let i = 0; i < 4; i += 1) await provider();
    const d = await create({ channel: 'sms', body: 'Hello from DumuWaks' });
    await request(app).post(`${URL}/${d._id}/start`).set(as(admin)).send({ totp: code() });
    await smsCampaign.tick({ now: ten, sleep: async () => {} });
    const doc = await Outreach.findById(d._id);
    expect(doc.status).toBe('paused');
    expect(doc.stoppedReason).toMatch(/3 times/);
    expect(await CampaignSend.countDocuments({ campaign: `outreach:${d._id}`, status: 'refused' })).toBe(3);
  });
});
