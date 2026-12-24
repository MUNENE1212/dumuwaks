/** Site traffic: daily counts from the pages, and the admin's view of them. */
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const { TrafficCount, TrafficVisitor } = require('../src/models/Traffic');
const traffic = require('../src/services/traffic.service');

const PHONE = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36';
const PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';
const NOW = Date.parse('2027-01-11T09:00:00Z');
let app;
const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' })}` });

beforeAll(async () => {
  await db.connect();
  app = express();
  app.set('trust proxy', 1);
  app.use(express.json());
  const routes = require('../src/routes/traffic.routes');
  app.use('/api/v1/public', routes.hit);
  app.use('/api/v1/admin/traffic', routes.admin);
});
afterAll(() => db.closeDatabase());
beforeEach(() => Promise.all([TrafficCount, TrafficVisitor, User].map((M) => M.collection.deleteMany({}))));

const hit = (o) => traffic.record({ kind: 'page', ip: '1.2.3.4', ua: PHONE, now: NOW, ...o });

it('cleans paths: no ids, no query strings, nothing that is not a path', () => {
  expect(traffic.cleanPath('/services/64b1f0c2a9e4d3b2c1a0f9e8?phone=0712')).toBe('/services/:id');
  expect(traffic.cleanPath('/Bookings/123456/')).toBe('/bookings/:id');
  expect(traffic.cleanPath('/a/b/c/d/e/f')).toBe('/a/b/c');
  expect(traffic.cleanPath('https://evil.com/x')).toBeNull();
  expect(traffic.cleanPath('/<script>')).toBeNull();
  expect(traffic.cleanSource('https://www.google.co.ke/', '')).toBe('google');
  expect(traffic.cleanSource('https://dumuwaks.co.ke/services', '')).toBeNull();
  expect(traffic.cleanSource('', '')).toBe('direct');
  expect(traffic.cleanSource('https://l.facebook.com/', 'Status_Dec')).toBe('status_dec');
});

it('a visitor is counted once a day; every page view is counted; bots are not', async () => {
  await hit({ path: '/', ref: 'https://www.google.com/' });
  await hit({ path: '/services', ref: 'https://dumuwaks.co.ke/' });
  await hit({ path: '/', ip: '5.6.7.8', ua: PC });
  await hit({ path: '/', ua: 'Googlebot/2.1' });
  await hit({ path: '/', ua: 'WhatsApp/2.23' }); // link preview, not a person
  const rows = await TrafficCount.find({}).lean();
  const get = (kind, key) => rows.find((r) => r.kind === kind && r.key === key)?.n || 0;
  expect(get('total', 'views')).toBe(3);
  expect(get('total', 'visitors')).toBe(2);
  expect([get('source', 'google'), get('source', 'direct')]).toEqual([1, 1]);
  expect([get('device', 'mobile'), get('device', 'desktop')]).toEqual([1, 1]);
  expect(get('page', '/')).toBe(2);
  // No address is stored anywhere.
  const stored = JSON.stringify([rows, await TrafficVisitor.find({}).lean()]);
  expect(stored).not.toContain('1.2.3.4');
  expect(stored).not.toContain('Android');
});

it('WhatsApp taps count only real references', async () => {
  expect(await traffic.record({ kind: 'wa', waRef: 'DW-BOOK-HOME', ip: '1.1.1.1', ua: PHONE, now: NOW })).toEqual({ counted: true });
  expect((await traffic.record({ kind: 'wa', waRef: 'DROP TABLE', ip: '1.1.1.1', ua: PHONE, now: NOW })).counted).toBe(false);
  expect(await TrafficCount.findOne({ kind: 'wa' }).lean()).toMatchObject({ key: 'DW-BOOK-HOME', n: 1 });
});

it('the public route takes a beacon (text/plain) and always answers 204', async () => {
  const send = (body, type = 'text/plain') => request(app).post('/api/v1/public/hit').set('Content-Type', type).set('User-Agent', PHONE).send(body);
  expect((await send(JSON.stringify({ p: '/careers', r: '' }))).status).toBe(204);
  expect((await send('not json')).status).toBe(204);
  expect((await send({ k: 'wa', w: 'DW-JOIN-CAREERS' }, 'application/json')).status).toBe(204);
  expect(await TrafficCount.countDocuments({ kind: 'page', key: '/careers' })).toBe(1);
  expect(await TrafficCount.countDocuments({ kind: 'wa', key: 'DW-JOIN-CAREERS' })).toBe(1);
});

it('the admin report adds sign-ups beside the visits; admins only', async () => {
  await hit({ path: '/', ref: 'https://www.google.com/' });
  await db.createTestUser({ role: 'technician' });
  const customer = await db.createTestUser();
  const admin = await db.createTestAdmin();
  expect((await request(app).get('/api/v1/admin/traffic').set(as(customer))).status).toBe(403);
  const res = await request(app).get('/api/v1/admin/traffic?days=7').set(as(admin));
  expect(res.status).toBe(200);
  expect(res.body.data.series).toHaveLength(7);
  expect(res.body.data.totals).toMatchObject({ signups: 2, technicians: 1 });
  // The hit above is dated NOW (a fixed day), so it counts only if that day is in the window.
  const report = await traffic.report({ days: 3, now: NOW });
  expect(report.totals).toMatchObject({ views: 1, visitors: 1 });
  expect(report.sources).toEqual([{ key: 'google', count: 1 }]);
  expect(report.countingSince).toBe('2027-01-11');
});
