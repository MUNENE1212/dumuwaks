/** One open list of what people can offer and book, managed by admins. */
const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const Booking = require('../src/models/Booking');
const ServiceCategory = require('../src/models/ServiceCategory');
const PricingConfig = require('../src/models/PricingConfig');
const categories = require('../src/services/category.service');
const pricing = require('../src/services/pricing.service');
const bot = require('../src/services/whatsapp/bot.service');
const { CATEGORIES } = require('../src/services/whatsapp/messages');
const { STARTER_CATEGORIES, STARTER_SLUGS } = require('../src/config/categories');

let app;
let admin;
let fundi;
let customer;
const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' })}` });
const RUIRU = [36.96, -1.145];

beforeAll(async () => {
  await db.connect();
  app = express();
  app.use(express.json());
  app.use('/api/v1/admin/categories', require('../src/routes/adminCategory.routes'));
  app.use('/api/v1/services', require('../src/routes/service.routes'));
  app.use('/api/v1/users', require('../src/routes/user.routes'));
  app.use('/api/v1/bookings', require('../src/routes/booking.routes'));
  app.use('/api/v1/pricing', require('../src/routes/pricing.routes'));
  app.use('/api/v1/public', require('../src/routes/public.routes'));
});
afterAll(() => db.closeDatabase());
beforeEach(async () => {
  await Promise.all([User, Booking, ServiceCategory, PricingConfig].map((m) => m.collection.deleteMany({})));
  categories.clearCache();
  admin = await db.createTestAdmin();
  await User.updateOne({ _id: admin._id }, { $set: { twoFactorEnabled: true } });
  fundi = await db.createTestUser({ role: 'technician', email: 'fundi@example.com' });
  customer = await db.createTestUser({ email: 'customer@example.com' });
});

const djs = () => ServiceCategory.collection.insertOne({ slug: 'djs', name: 'DJs', displayName: 'DJs', description: 'Music', isActive: true, tags: ['dj', 'music'] });
const list = async () => (await request(app).get('/api/v1/services/categories')).body.data.map((c) => c.slug);

describe('the shared list', () => {
  it('the site keeps the same starter list as the backend', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../frontend/src/config/categories.ts'), 'utf8');
    const copy = [...src.matchAll(/\{ value: '([^']+)', label: '([^']+)' \}/g)].map((m) => [m[1], m[2]]);
    expect(copy).toEqual(STARTER_CATEGORIES.map(([slug, label]) => [slug, label]));
  });

  it('WhatsApp only offers slugs that exist', () => {
    expect(CATEGORIES.map((c) => c.key).filter((k) => !STARTER_SLUGS.includes(k))).toEqual([]);
  });

  it('nothing else in the backend keeps a closed list', () => {
    const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(path.join(dir, f.name)) : [path.join(dir, f.name)]));
    const bad = ['models', 'routes', 'controllers', 'services'].flatMap((d) => files(path.join(__dirname, '../src', d)))
      .filter((f) => /\[\s*'plumbing',\s*'electrical'/.test(fs.readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});

describe('providers', () => {
  it('can offer anything: a missing kind of work is on their profile at once, public after an admin shows it', async () => {
    await djs();
    const res = await request(app).post('/api/v1/services/categories/suggest').set(as(fundi)).send({ name: 'Beehive  installation' });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ slug: 'beehive-installation', displayName: 'Beehive installation', isActive: false });
    expect(await list()).toEqual(['djs']);

    const save = await request(app).put(`/api/v1/users/${fundi._id}`).set(as(fundi)).send({ skills: [{ name: 'Hives', category: 'beehive-installation', yearsOfExperience: 3, verified: true }] });
    expect(save.status).toBe(200);
    const [skill] = (await User.findById(fundi._id)).skills;
    expect(skill).toMatchObject({ category: 'beehive-installation', verified: false }); // nobody marks their own skill checked

    const seen = (await request(app).get('/api/v1/admin/categories').set(as(admin))).body.data;
    expect(seen[0]).toMatchObject({ slug: 'beehive-installation', waiting: true, technicians: 1 });
    expect((await request(app).patch(`/api/v1/admin/categories/${seen[0]._id}`).set(as(admin)).send({ isActive: true })).status).toBe(200);
    expect(await list()).toContain('beehive-installation');
    await User.updateOne({ _id: fundi._id }, { $set: { isEmailVerified: true } });
    expect((await request(app).get('/api/v1/public/technicians?serviceCategory=beehive-installation')).body.data.technicians).toHaveLength(1);
    const found = await request(app).get('/api/v1/services/categories/beehive-installation/technicians');
    expect(found.body.data).toHaveLength(1);
    expect(found.body.data[0]).toMatchObject({ completedJobs: 0, verification: { isVerified: false }, priceRange: { min: expect.any(Number) } });
    expect(JSON.stringify(found.body)).not.toMatch(/phoneNumber|email|kyc/);
  });

  it('a near match returns the one that exists', async () => {
    await djs();
    const res = await request(app).post('/api/v1/services/categories/suggest').set(as(fundi)).send({ name: 'dj' });
    expect([res.status, res.body.data.slug]).toEqual([200, 'djs']);
    expect((await request(app).post('/api/v1/services/categories/suggest').set(as(customer)).send({ name: 'x y' })).status).toBe(403);
  });

  it('a made-up category is refused', async () => {
    fundi.skills = [{ name: 'x', category: 'not-a-thing' }];
    await expect(fundi.save()).rejects.toThrow('not a kind of work');
  });
});

describe('admins', () => {
  it('add, rename, order and hide; hiding keeps profiles working; only admins', async () => {
    await djs();
    expect((await request(app).get('/api/v1/admin/categories').set(as(fundi))).status).toBe(403);
    const made = await request(app).post('/api/v1/admin/categories').set(as(admin)).send({ displayName: 'Borehole drilling' });
    expect(made.status).toBe(201);
    expect((await request(app).post('/api/v1/admin/categories').set(as(admin)).send({ displayName: 'borehole-drilling' })).status).toBe(409);
    fundi.skills = [{ name: 'Boreholes', category: 'borehole-drilling' }];
    await fundi.save();

    const patch = (body) => request(app).patch(`/api/v1/admin/categories/${made.body.data._id}`).set(as(admin)).send(body);
    await patch({ displayName: 'Boreholes & pumps', sortOrder: 1 });
    expect(await list()).toEqual(['borehole-drilling', 'djs']);
    await patch({ isActive: false });
    expect(await list()).toEqual(['djs']);
    const again = await User.findById(fundi._id);
    again.bio = 'still works';
    await again.save();
  });
});

describe('booking any kind of work', () => {
  const body = (extra) => ({ serviceType: 'Wedding', description: 'Music for 100 people', scheduledDate: new Date(Date.now() + 5 * 864e5).toISOString(), scheduledTime: '10:00', serviceLocation: { type: 'Point', coordinates: RUIRU, address: 'Ruiru' }, ...extra });
  const book = (extra) => request(app).post('/api/v1/bookings').set(as(customer)).send(body(extra));

  it('works by id or slug, for a category with no price of its own', async () => {
    const { insertedId } = await djs();
    await PricingConfig.getOrCreateDefault();
    const start = await pricing.calculatePrice({ serviceCategory: 'djs', serviceType: 'Wedding' });
    expect(start.success).toBe(true);
    for (const serviceCategory of [String(insertedId), 'djs']) {
      const res = await book({ serviceCategory });
      expect([res.status, res.body.message]).toEqual([201, expect.any(String)]);
    }
    expect(await Booking.countDocuments({ serviceCategory: 'djs' })).toBe(2);
    expect((await book({ serviceCategory: 'nope' })).status).toBe(400);
    const types = await request(app).get('/api/v1/pricing/service-types/djs');
    expect(types.body.serviceTypes).toHaveLength(1);
  });

  it('WhatsApp understands any category by name', async () => {
    await djs();
    const s = { state: 'book:category', data: {}, markModified: () => {}, phone: '254700000000', mode: 'bot' };
    await bot.respond(s, { text: 'I want a DJ' });
    expect(s).toMatchObject({ state: 'book:describe', data: { category: 'djs' } });
  });
});
