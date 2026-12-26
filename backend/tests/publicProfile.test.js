/**
 * Profile reads by anyone else return the public card only: never an email,
 * a phone number, settings or account state. The person themselves and staff
 * still get the whole record. The public list holds active technicians only.
 */
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');

let app;
const token = (u) => `Bearer ${jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;
const PRIVATE = ['email', 'phoneNumber', 'notificationPreferences', 'status', 'subscription', 'supportInfo', 'lastLogin', 'isEmailVerified', 'isPhoneVerified', 'twoFactorEnabled', 'businessLicense', 'kyc', 'payoutDestination'];

beforeAll(async () => {
  await db.connect();
  app = express();
  app.use(express.json());
  app.use('/api/v1/users', require('../src/routes/user.routes'));
});
afterAll(() => db.closeDatabase());

let tech;
let customer;
let other;
let support;
beforeEach(async () => {
  await User.collection.deleteMany({});
  tech = await db.createTestUser({
    role: 'technician',
    firstName: 'Wanjiru',
    bio: 'Wedding photos',
    location: { type: 'Point', coordinates: [36.8, -1.28], address: 'Ngong Road', city: 'Nairobi', county: 'Nairobi' },
  });
  customer = await db.createTestUser({
    role: 'customer',
    location: { type: 'Point', coordinates: [36.9, -1.3], address: 'House 12, Lane 4', city: 'Nairobi', county: 'Nairobi' },
  });
  other = await db.createTestUser({ role: 'customer' });
  support = await db.createTestUser({ role: 'support' });
});

const leaks = (u) => PRIVATE.filter((k) => u[k] !== undefined);

describe('one profile', () => {
  it('a visitor sees the public card of a technician, with no contact details', async () => {
    const res = await request(app).get(`/api/v1/users/${tech._id}`);
    expect(res.status).toBe(200);
    expect(res.body.user.firstName).toBe('Wanjiru');
    expect(res.body.user.bio).toBe('Wedding photos');
    expect(res.body.user.verification).toEqual({ isVerified: false, verifiedAt: null });
    expect(res.body.user.stats).toBeDefined();
    expect(leaks(res.body.user)).toEqual([]);
  });

  it('another signed-in person sees the same card', async () => {
    const res = await request(app).get(`/api/v1/users/${tech._id}`).set('Authorization', token(other));
    expect(leaks(res.body.user)).toEqual([]);
  });

  it("a provider's exact address and position are not public either", async () => {
    const res = await request(app).get(`/api/v1/users/${tech._id}`);
    expect(res.body.user.location).toEqual({ city: 'Nairobi', county: 'Nairobi' });
    const list = await request(app).get('/api/v1/users');
    expect(JSON.stringify(list.body)).not.toMatch(/coordinates|Ngong Road/);
  });

  it("a customer's exact address and position are not public", async () => {
    const res = await request(app).get(`/api/v1/users/${customer._id}`);
    expect(res.status).toBe(200);
    expect(res.body.user.location).toEqual({ city: 'Nairobi', county: 'Nairobi' });
  });

  it('the person themselves sees their whole record', async () => {
    const res = await request(app).get(`/api/v1/users/${customer._id}`).set('Authorization', token(customer));
    expect(res.body.user.email).toBe(customer.email);
    expect(res.body.user.phoneNumber).toBe(customer.phoneNumber);
  });

  it('staff see the whole record', async () => {
    const res = await request(app).get(`/api/v1/users/${tech._id}`).set('Authorization', token(support));
    expect(res.body.user.email).toBe(tech.email);
  });

  it('a suspended account has no public page', async () => {
    await User.updateOne({ _id: tech._id }, { $set: { status: 'suspended' } });
    expect((await request(app).get(`/api/v1/users/${tech._id}`)).status).toBe(404);
    expect((await request(app).get(`/api/v1/users/${tech._id}`).set('Authorization', token(support))).status).toBe(200);
  });
});

describe('the list', () => {
  it('a visitor gets active technicians only, as public cards', async () => {
    const res = await request(app).get('/api/v1/users?limit=100');
    expect(res.status).toBe(200);
    expect(res.body.users.map((u) => u._id)).toEqual([String(tech._id)]);
    expect(leaks(res.body.users[0])).toEqual([]);
  });

  it('asking for another role or a huge page does not widen it', async () => {
    const res = await request(app).get('/api/v1/users?role=support&limit=100000&sort=password');
    expect(res.status).toBe(200);
    expect(res.body.users.map((u) => u.role)).toEqual(['technician']);
  });

  it('a non-string filter is ignored, not trusted', async () => {
    const res = await request(app).get('/api/v1/users?role[$ne]=x&search[$gt]=');
    expect(res.status).toBe(200);
    expect(res.body.users.every((u) => u.role === 'technician')).toBe(true);
  });

  it('staff can list anyone with the whole record', async () => {
    const res = await request(app).get('/api/v1/users?role=customer').set('Authorization', token(support));
    expect(res.body.users).toHaveLength(2);
    expect(res.body.users[0].email).toBeDefined();
  });
});
