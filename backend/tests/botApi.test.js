/** The WhatsApp assistant's API: the key, what it may see, and what it may file. */
const KEY = ['bot', 'key', 'for', 'tests', 'only', 'x'.repeat(20)].join('-');
const express = require('express');
const request = require('supertest');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const Booking = require('../src/models/Booking');
const SupportTicket = require('../src/models/SupportTicket');
const WhatsAppRequest = require('../src/models/WhatsAppRequest');
const fs = require('fs');
const path = require('path');

let app;
const RUIRU = [36.9606, -1.1489];
const JUJA = [37.0144, -1.1018];
const MOMBASA = [39.6682, -4.0435];
const bot = (key = KEY) => ({ get: (u) => request(app).get(`/api/v1/bot${u}`).set(key ? { 'X-Bot-Key': key } : {}), post: (u, b) => request(app).post(`/api/v1/bot${u}`).set(key ? { 'X-Bot-Key': key } : {}).send(b) });
const fundi = (over = {}) =>
  db.createTestUser({
    role: 'technician',
    firstName: 'Otieno',
    lastName: 'Secretsurname',
    phoneNumber: `+2547${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`,
    status: 'active',
    skills: [{ name: 'Plumbing', category: 'plumbing' }],
    availability: { isAvailable: true },
    location: { type: 'Point', coordinates: JUJA, city: 'Juja', address: 'House 12, Exact Street' },
    kyc: { verified: true, verifiedAt: new Date() },
    ...over,
  });

beforeAll(async () => {
  await db.connect();
  await SupportTicket.createIndexes();
  await WhatsAppRequest.createIndexes();
  app = express();
  app.use('/api/v1/bot', express.json(), require('../src/routes/bot.routes'));
});
afterAll(() => db.closeDatabase());
beforeEach(async () => {
  process.env.BOT_API_KEY = KEY;
  await Promise.all([User.collection.deleteMany({}), Booking.collection.deleteMany({}), SupportTicket.collection.deleteMany({}), WhatsAppRequest.collection.deleteMany({})]);
});

describe('the key', () => {
  it('no key, a wrong key: 401; key not set on the server: 404 for everything', async () => {
    expect((await bot(null).get('/technicians?category=plumbing&area=Ruiru')).status).toBe(401);
    expect((await bot('wrong'.repeat(8)).get('/technicians?category=plumbing&area=Ruiru')).status).toBe(401);
    delete process.env.BOT_API_KEY;
    expect((await bot().get('/technicians?category=plumbing&area=Ruiru')).status).toBe(404);
    expect((await bot().post('/problems', {})).status).toBe(404);
  });

  it('sends no CORS headers', async () => {
    const r = await bot().get('/technicians?category=plumbing&area=Ruiru').set('Origin', 'https://dumuwaks.co.ke');
    expect(r.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('technicians', () => {
  it('only ID-checked, active, available people with the trade, nearest first, at most 3, and only these keys', async () => {
    const near = await fundi({ location: { type: 'Point', coordinates: RUIRU, city: 'Ruiru' }, rating: { average: 4.66, count: 3 } });
    await fundi();
    await fundi({ location: { type: 'Point', coordinates: [37.0693, -1.0333], city: 'Thika' } });
    await fundi({ location: { type: 'Point', coordinates: [36.943, -1.1895] } }); // 4th nearby: not shown
    await fundi({ firstName: 'Unchecked', kyc: { verified: false } });
    await fundi({ firstName: 'Suspended', status: 'suspended' });
    await fundi({ firstName: 'Busy', availability: { isAvailable: false } });
    await fundi({ firstName: 'Electrician', skills: [{ name: 'Wiring', category: 'electrical' }] });
    await fundi({ firstName: 'Faraway', location: { type: 'Point', coordinates: MOMBASA } });

    const r = await bot().get('/technicians?category=plumbing&area=ruiru');
    expect(r.status).toBe(200);
    const list = r.body.data.technicians;
    expect(list).toHaveLength(3);
    expect(list.map((t) => t.firstName)).toEqual(['Otieno', 'Otieno', 'Otieno']);
    expect(list[0]).toEqual({
      id: String(near._id), firstName: 'Otieno', trade: expect.any(String), area: 'Ruiru', distanceKm: 1, idChecked: true,
      rating: { average: 4.7, count: 3 },
      bookingLink: `https://dumuwaks.co.ke/booking-flow?category=plumbing&technician=${near._id}&area=Ruiru&src=wa`,
    });
    for (const t of list) expect(Object.keys(t).sort()).toEqual(['area', 'bookingLink', 'distanceKm', 'firstName', 'id', 'idChecked', 'rating', 'trade']);
    expect(list[1].rating).toBeNull();
    expect(JSON.stringify(r.body)).not.toMatch(/Secretsurname|\+2547|Exact Street|coordinates|kyc|36\.96|Unchecked|Suspended|Busy|Faraway/);
    expect(r.body.data).toMatchObject({ area: 'Ruiru' });
  });

  it('by lat and lng', async () => {
    await fundi();
    const r = await bot().get(`/technicians?category=plumbing&lat=${JUJA[1]}&lng=${JUJA[0]}`);
    expect(r.body.data.technicians).toHaveLength(1);
    expect(r.body.data.area).toBe('Juja');
  });

  it('nobody: an empty list and why', async () => {
    expect((await bot().get('/technicians?category=plumbing&area=Ruiru')).body.data).toMatchObject({ technicians: [], reason: 'none_in_trade' });
    await fundi({ location: { type: 'Point', coordinates: MOMBASA } });
    expect((await bot().get('/technicians?category=plumbing&area=Ruiru')).body.data).toMatchObject({ technicians: [], reason: 'none_in_area' });
  });

  it('an unknown trade or area: 400 with the accepted values', async () => {
    const t = await bot().get('/technicians?category=astrology&area=Ruiru');
    expect(t.status).toBe(400);
    expect(t.body.accepted.category).toContain('plumbing');
    const a = await bot().get('/technicians?category=plumbing&area=Atlantis');
    expect(a.status).toBe(400);
    expect(a.body.accepted.area).toContain('Ruiru');
    expect((await bot().get('/technicians?category=plumbing&lat=51.5&lng=-0.1')).status).toBe(400);
  });
});

describe('a booking', () => {
  let booking;
  let customer;
  beforeEach(async () => {
    customer = await db.createTestUser({ role: 'customer', phoneNumber: '+254712345678' });
    const t = await fundi();
    const b = await Booking.collection.insertOne({ bookingNumber: 'BK2612000101', status: 'accepted', customer: customer._id, technician: t._id, serviceCategory: 'plumbing', scheduledDate: new Date('2026-12-28T09:00:00Z') });
    booking = b.insertedId;
  });

  it('plain words for the customer’s phone, in any usual form', async () => {
    for (const phone of ['0712345678', '+254712345678', '254 712 345 678']) {
      const r = await bot().get(`/bookings/bk2612000101?phone=${encodeURIComponent(phone)}`);
      expect(r.status).toBe(200);
      expect(r.body.data).toEqual({
        bookingNumber: 'BK2612000101', status: 'Accepted by the technician', date: '2026-12-28', trade: expect.any(String),
        nextStep: expect.stringMatching(/deposit/), link: `https://dumuwaks.co.ke/bookings/${booking}`,
      });
    }
  });

  it('a wrong phone and an unknown booking get the same 404', async () => {
    const wrong = await bot().get('/bookings/BK2612000101?phone=0799000000');
    const unknown = await bot().get('/bookings/BK0000000000?phone=0712345678');
    expect(wrong.status).toBe(404);
    expect(unknown.status).toBe(404);
    expect(wrong.body).toEqual(unknown.body);
  });

  it('5 tries an hour per booking number, right or wrong', async () => {
    for (let i = 0; i < 5; i += 1) await bot().get(`/bookings/BK2612000555?phone=07${i}0000000`);
    expect((await bot().get('/bookings/BK2612000555?phone=0712345678')).status).toBe(429);
    expect((await bot().get('/bookings/BK2612000101?phone=0712345678')).status).toBe(200); // other bookings unaffected
  });
});

describe('problems', () => {
  const problem = (over = {}) => ({ phone: '0711222333', description: 'The fundi left water running under the sink.', category: 'complaint', idempotencyKey: 'test-message-1', ...over });

  it('the same problem sent twice makes one ticket; a caller with no account is kept as a phone number', async () => {
    const [a, b] = await Promise.all([bot().post('/problems', problem()), bot().post('/problems', problem())]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(a.body.data.ticketNumber).toBe(b.body.data.ticketNumber);
    expect(await SupportTicket.countDocuments()).toBe(1);
    const t = await SupportTicket.findOne().lean();
    expect(t).toMatchObject({ source: 'whatsapp', contactPhone: '+254711222333', category: 'complaint', priority: 'high' });
    expect(t.customer).toBeUndefined();
  });

  it('links an account and a booking only when the phone matches', async () => {
    const c = await db.createTestUser({ role: 'customer', phoneNumber: '+254711222333' });
    const b = await Booking.collection.insertOne({ bookingNumber: 'BK2612000777', status: 'completed', customer: c._id });
    await bot().post('/problems', problem({ bookingNumber: 'BK2612000777' }));
    const t = await SupportTicket.findOne().lean();
    expect(String(t.customer)).toBe(String(c._id));
    expect(String(t.relatedBooking)).toBe(String(b.insertedId));
    await bot().post('/problems', problem({ phone: '0799888777', bookingNumber: 'BK2612000777', idempotencyKey: 'test-message-2' }));
    expect((await SupportTicket.findOne({ idempotencyKey: 'test-message-2' }).lean()).relatedBooking).toBeUndefined();
  });

  it('refuses short text, an unknown kind and a missing key', async () => {
    expect((await bot().post('/problems', problem({ description: 'short' }))).status).toBe(400);
    expect((await bot().post('/problems', problem({ category: 'fraud' }))).status).toBe(400);
    expect((await bot().post('/problems', problem({ idempotencyKey: undefined }))).status).toBe(400);
  });
});

describe('requests from the Emen line', () => {
  const ask = (over = {}) => ({
    phone: '0712 345 678', kind: 'booking', name: 'Wanjiru', trade: 'plumbing', area: 'Ruiru',
    description: 'Kitchen sink leaking under the cupboard', preferredDate: 'kesho asubuhi',
    ref: 'DW-BOOK-SVC', page: 'services/plumbing', idempotencyKey: 'wa0799:abc12345', ...over,
  });

  it('a fundi request lands in DumuWaks with where it came from; the same key is one request', async () => {
    const a = await bot().post('/requests', ask());
    expect(a.status).toBe(201);
    expect(a.body.data.reference).toMatch(/^WR-\d{6}-\d{4}$/);
    const b = await bot().post('/requests', ask({ description: 'sent again' }));
    expect(b.status).toBe(200);
    expect(b.body.data.reference).toBe(a.body.data.reference);
    const rows = await WhatsAppRequest.find().lean();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'booking', phone: '254712345678', serviceCategory: 'plumbing', status: 'open',
      location: { text: 'Ruiru' }, preferredDate: 'kesho asubuhi',
      source: { channel: 'wa-0799', ref: 'DW-BOOK-SVC', page: 'services/plumbing' },
    });
  });

  it('links an existing account by phone; an unknown trade stays in the words, never invented', async () => {
    const u = await fundi({ phoneNumber: '+254722000111' });
    await bot().post('/requests', ask({ phone: '0722000111', kind: 'join', trade: 'roof thatching', idempotencyKey: 'wa0799:join0001' }));
    const r = await WhatsAppRequest.findOne({ kind: 'join' }).lean();
    expect(String(r.user)).toBe(String(u._id));
    expect(r.serviceCategory).toBeUndefined();
    expect(r.description).toMatch(/^Trade: roof thatching\./);
  });

  it('drops a ref or page that is not one of ours; refuses a bad phone, kind or key', async () => {
    await bot().post('/requests', ask({ ref: '<script>', page: 'http://evil', idempotencyKey: 'wa0799:refs0001' }));
    await bot().post('/requests', ask({ ref: 'DW-REFUND-X', idempotencyKey: 'wa0799:refs0002' }));
    expect((await WhatsAppRequest.findOne({ idempotencyKey: 'wa0799:refs0002' }).lean()).source.ref).toBeUndefined();
    const r = await WhatsAppRequest.findOne({ idempotencyKey: 'wa0799:refs0001' }).lean();
    expect(r.source.ref).toBeUndefined();
    expect(r.source.page).toBeUndefined();
    expect((await bot().post('/requests', ask({ phone: '12345', idempotencyKey: 'wa0799:bad00001' }))).status).toBe(400);
    expect((await bot().post('/requests', ask({ kind: 'refund', idempotencyKey: 'wa0799:bad00002' }))).status).toBe(400);
    expect((await bot().post('/requests', ask({ idempotencyKey: 'x' }))).status).toBe(400);
    expect((await bot(null).post('/requests', ask())).status).toBe(401);
  });
});

describe('people', () => {
  it('says whether a phone is a user, with the role and ID check only', async () => {
    const u = await fundi({ phoneNumber: '+254733000222' });
    const r = await bot().get('/people?phone=0733000222');
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({ known: true, id: String(u._id), role: 'technician', idChecked: true });
    expect((await bot().get('/people?phone=0700000000')).body.data).toEqual({ known: false });
    expect((await bot().get('/people?phone=abc')).status).toBe(400);
    expect((await bot(null).get('/people?phone=0733000222')).status).toBe(401);
  });
});

it('the towns list is the same in the app and the server', () => {
  const root = path.join(__dirname, '../..');
  expect(fs.readFileSync(path.join(root, 'frontend/src/config/towns.json'), 'utf8')).toBe(fs.readFileSync(path.join(root, 'backend/src/config/towns.json'), 'utf8'));
});
