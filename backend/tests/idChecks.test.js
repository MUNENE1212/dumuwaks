/** ID checks: private photos, staff decisions, 30-day deletion; joining and the launch list. */
const fs = require('fs');
const os = require('os');
const path = require('path');
process.env.KYC_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kyc-'));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const IdCheck = require('../src/models/IdCheck');
const { purge } = require('../src/services/kyc/idCheck.service');

const URL = '/api/v1/kyc';
const PHOTO = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('this is the national id photo of a person')]);
// The kind of password a phone suggests: a dash is the only symbol
const MADE_UP = ['new', 'Fundi', 7001].join('-');
let app;
let fundi;
let support;
let admin;
const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' })}` });
const send = (who = fundi, over = {}) => {
  const r = request(app).post(URL).set(as(who));
  for (const [side, buf] of Object.entries({ front: PHOTO, back: PHOTO, selfie: PHOTO, ...over })) if (buf) r.attach(side, buf, `${side}.jpg`);
  return r;
};
const queue = (who, status = 'pending') => request(app).get(`${URL}?status=${status}`).set(as(who));
const file = (link, who) => request(app).get(`/api/v1${link}`).set(who ? as(who) : {});
const onDisk = () => fs.readdirSync(process.env.KYC_DIR);

beforeAll(async () => {
  await db.connect();
  await IdCheck.createIndexes();
  app = express();
  app.use(express.json());
  app.use(URL, require('../src/routes/kyc.routes'));
  app.use('/api/v1/admin', require('../src/routes/launch.routes'));
  app.use('/api/v1/auth', require('../src/routes/auth.routes'));
  app.use('/api/v1/users', require('../src/routes/user.routes'));
  app.use('/api/v1/services', require('../src/routes/service.routes'));
});
afterAll(async () => {
  fs.rmSync(process.env.KYC_DIR, { recursive: true, force: true });
  await db.closeDatabase();
});
beforeEach(async () => {
  await Promise.all([User.collection.deleteMany({}), IdCheck.deleteMany({})]);
  for (const f of onDisk()) fs.rmSync(path.join(process.env.KYC_DIR, f));
  fundi = await db.createTestUser({ role: 'technician', email: 'fundi@example.com' });
  support = await db.createTestUser({ role: 'support', email: 'support@example.com' });
  admin = await db.createTestAdmin();
  await User.updateOne({ _id: admin._id }, { $set: { twoFactorEnabled: true } });
});

describe('sending', () => {
  it('stores three encrypted files, once, and tells the technician where it stands', async () => {
    expect((await send()).status).toBe(201);
    expect(onDisk()).toHaveLength(3);
    for (const f of onDisk()) expect(fs.readFileSync(path.join(process.env.KYC_DIR, f)).includes('national id')).toBe(false);
    expect((await send()).body.code).toBe('WAITING');
    expect(onDisk()).toHaveLength(3);
    const me = await request(app).get(`${URL}/me`).set(as(fundi));
    expect(me.body.data.id.state).toBe('pending');
    expect(JSON.stringify(me.body)).not.toMatch(/\.bin|file\//);
  });

  it('refuses missing photos, files that are not photos, and everyone but technicians', async () => {
    expect((await send(fundi, { selfie: null })).body.code).toBe('MISSING');
    expect((await send(fundi, { back: Buffer.from('<script>alert(1)</script>') })).body.code).toBe('NOT_A_PHOTO');
    expect((await send(await db.createTestUser({ email: 'c@example.com' }))).status).toBe(403);
    expect((await request(app).post(URL)).status).toBe(401);
    expect(onDisk()).toHaveLength(0);
  });

  it('two sends at the same moment leave one check and three files', async () => {
    const codes = (await Promise.all([send(), send()])).map((r) => r.status).sort();
    expect(codes).toEqual([201, 409]);
    expect(await IdCheck.countDocuments()).toBe(1);
    expect(onDisk()).toHaveLength(3);
  });

  it('is closed in production until the folder is set', async () => {
    const { KYC_DIR, NODE_ENV } = process.env;
    delete process.env.KYC_DIR;
    process.env.NODE_ENV = 'production';
    try {
      expect((await send()).body.code).toBe('NOT_OPEN');
    } finally {
      Object.assign(process.env, { KYC_DIR, NODE_ENV });
    }
  });
});

describe('who can see the photos', () => {
  it('only the staff member the link was made for, logged in, for five minutes', async () => {
    await send();
    const [row] = (await queue(support)).body.data;
    const link = row.photos.front;
    const ok = await file(link, support);
    expect(ok.status).toBe(200);
    expect(ok.headers).toMatchObject({ 'content-type': 'image/jpeg', 'cache-control': 'no-store' });
    expect(Buffer.compare(ok.body, PHOTO)).toBe(0);

    const customer = await db.createTestUser({ email: 'c2@example.com' });
    expect((await file(link)).status).toBe(401);
    expect((await file(link, fundi)).status).toBe(403);
    expect((await file(link, customer)).status).toBe(403);
    expect((await file(link, admin)).status).toBe(403); // made for someone else
    expect((await file(link.split('?')[0], support)).status).toBe(403);
    expect((await file(link.replace('/front', '/back'), support)).status).toBe(403);
    const old = jwt.sign({ c: String(row._id), f: 'front', s: String(support._id), use: 'id-photo' }, process.env.JWT_SECRET, { expiresIn: -1 });
    expect((await file(`${link.split('?')[0]}?t=${old}`, support)).body.code).toBe('LINK_EXPIRED');
    // A login token is not a photo link
    expect((await file(`${link.split('?')[0]}?t=${as(support).Authorization.slice(7)}`, support)).status).toBe(403);
    expect((await queue(fundi)).status).toBe(403);
    expect((await IdCheck.findById(row._id)).views).toHaveLength(1);
  });
});

describe('deciding', () => {
  const decide = (id, body, who = support) => request(app).post(`${URL}/${id}/decision`).set(as(who)).send(body);

  it('oldest first; approve shows the badge and records who and when; one decision only', async () => {
    const second = await db.createTestUser({ role: 'technician', email: 'two@example.com' });
    await send();
    await send(second);
    const rows = (await queue(support)).body.data;
    expect(rows.map((r) => String(r.technician._id))).toEqual([String(fundi._id), String(second._id)]);
    expect((await decide(rows[0]._id, { approve: true }, fundi)).status).toBe(403);
    expect((await decide(rows[0]._id, { approve: true })).status).toBe(200);
    expect((await decide(rows[0]._id, { approve: false, reason: 'x' }, admin)).body.code).toBe('DECIDED');
    expect((await User.findById(fundi._id)).kyc).toMatchObject({ verified: true, verifiedBy: support._id });
    expect((await queue(support, 'decided')).body.data[0]).toMatchObject({ status: 'approved', decidedBy: expect.any(String), decidedAt: expect.any(String) });
    // The checked name cannot then be swapped for another
    const rename = await request(app).put(`/api/v1/users/${fundi._id}`).set(as(fundi)).send({ firstName: 'Someone' });
    expect(rename.body.code).toBe('NAME_CHECKED');
  });

  it('a rejection needs a reason, the technician reads it and can send again', async () => {
    await send();
    const [row] = (await queue(support)).body.data;
    expect((await decide(row._id, { approve: false })).body.code).toBe('REASON');
    await decide(row._id, { approve: false, reason: 'The back is blurred.' });
    const me = (await request(app).get(`${URL}/me`).set(as(fundi))).body.data;
    expect(me.id).toMatchObject({ state: 'rejected', reason: 'The back is blurred.' });
    expect((await User.findById(fundi._id)).kyc?.verified).toBeFalsy();
    expect((await send()).status).toBe(201);
  });
});

describe('deleting the photos', () => {
  const day = 24 * 60 * 60 * 1000;

  it('30 days after the decision, not before; the record stays', async () => {
    await send();
    const now = Date.now();
    expect(await purge(new Date(now + 90 * day))).toBe(0); // still waiting for a decision
    const check = await IdCheck.findOneAndUpdate({}, { status: 'approved', decidedBy: support._id, decidedAt: new Date(now) }, { returnDocument: 'after' });
    expect(await purge(new Date(now + 29 * day))).toBe(0);
    expect(onDisk()).toHaveLength(3);
    expect(await purge(new Date(now + 31 * day))).toBe(1);
    expect(onDisk()).toHaveLength(0);
    expect(await IdCheck.findById(check._id).lean()).toMatchObject({ status: 'approved', decidedBy: support._id, filesDeletedAt: expect.any(Date) });
    expect((await queue(support, 'decided')).body.data[0].photos).toBeNull();
  });

  it('at once when the account is closed', async () => {
    await send();
    await request(app).delete(`/api/v1/users/${fundi._id}`).set(as(fundi));
    expect(await purge()).toBe(1);
    expect(onDisk()).toHaveLength(0);
  });
});

describe('joining', () => {
  const join = (n, extra) => request(app).post('/api/v1/auth/register').send({ firstName: 'New', lastName: 'Fundi', email: `new${n}@example.com`, phoneNumber: `07120001${n}`, password: MADE_UP, role: 'technician', ...extra });

  it('remembers a known source and drops any other', async () => {
    await join(10, { src: 'status' });
    await join(11, { src: '<b>x</b>' });
    expect((await User.findOne({ email: 'new10@example.com' })).signupSource).toBe('status');
    const other = await User.findOne({ email: 'new11@example.com' });
    expect(other).toBeTruthy();
    expect(other.signupSource).toBeUndefined();
  });

  it('each step saves on its own, and with a skill and an area customers find them', async () => {
    const { body } = await join(12);
    const auth = { Authorization: `Bearer ${body.token}` };
    const me = async () => (await request(app).get(`${URL}/me`).set(auth)).body.data.steps;
    const save = (data) => request(app).put(`/api/v1/users/${body.user._id}`).set(auth).send(data);
    expect(await me()).toEqual({ email: false, work: false, area: false, id: false, payout: false });
    await save({ skills: [{ name: 'CCTV', category: 'cctv-security', yearsOfExperience: 2 }] });
    expect(await me()).toMatchObject({ work: true, area: false }); // left here; comes back later
    await save({ location: { coordinates: [36.96, -1.149], address: 'Ruiru', city: 'Ruiru' } });
    expect(await me()).toMatchObject({ work: true, area: true });
    await User.updateOne({ _id: body.user._id }, { $set: { isEmailVerified: true } });
    const found = await request(app).get('/api/v1/services/categories/cctv-security/technicians');
    expect(found.body.data.map((t) => t._id)).toEqual([body.user._id]);
  });
});

describe('launch list and counts', () => {
  it('says what each technician is missing; staff only', async () => {
    const make = (n, set) => db.createTestUser({ role: 'technician', email: `t${n}@example.com` }).then((u) => User.collection.updateOne({ _id: u._id }, { $set: set }));
    const ruiru = { type: 'Point', coordinates: [36.96, -1.149], city: 'Ruiru' };
    const kisumu = { type: 'Point', coordinates: [34.76, -0.09], city: 'Kisumu' };
    const skills = [{ name: 'Wiring', category: 'electrical' }];
    await User.collection.updateOne({ _id: fundi._id }, { $set: { location: { type: 'Point', coordinates: [0, 0] }, skills: [] } });
    await make(1, { location: ruiru, skills, kyc: { verified: true } });
    await make(2, { location: kisumu, skills, kyc: { verified: true } });
    const get = (p, who) => request(app).get(`/api/v1/admin/${p}`).set(as(who));
    expect((await get('launch-readiness', support)).body.data).toMatchObject({ technicians: 3, withSkill: 2, withLocation: 2, idChecked: 2, idCheckedNearRuiru: 1 });
    const rows = (await get('launch-list', support)).body.data;
    expect(rows.at(-1)).toMatchObject({ _id: String(fundi._id), phoneNumber: expect.any(String), missing: expect.arrayContaining(['work', 'area', 'id', 'payout']) });
    expect((await get('launch-list', fundi)).status).toBe(403);
    expect((await request(app).get('/api/v1/admin/launch-readiness')).status).toBe(401);
  });
});
