/**
 * Outreach to the people it is meant for: providers by kind of work, place,
 * and what they still have to do; and invite links that remember who invited.
 */
const express = require('express');
const request = require('supertest');
const db = require('./utils/dbHandler');

jest.mock('../src/config/redis', () => ({ get: jest.fn().mockResolvedValue(null), set: jest.fn().mockResolvedValue('OK'), del: jest.fn().mockResolvedValue(0) }));
jest.mock('../src/services/email.service', () => ({ sendVerificationEmail: jest.fn(), sendEmail: jest.fn(), sendPasswordResetEmail: jest.fn() }));

const User = require('../src/models/User');
const { audienceReason, stepsLeft } = require('../src/services/email/outreach');

const provider = (extra = {}) => ({
  role: 'technician',
  isEmailVerified: true,
  skills: [{ category: 'photographers' }],
  location: { city: 'Kisumu', county: 'Kisumu', coordinates: [34.7, -0.1] },
  kyc: { verified: true },
  payoutDestination: { method: 'mpesa' },
  createdAt: new Date(),
  ...extra,
});
const doc = (audience) => ({ audience: { roles: ['technician', 'customer'], ...audience } });

describe('who an outreach reaches', () => {
  it('by kind of work: providers offering any of them', () => {
    expect(audienceReason(doc({ categories: ['photographers', 'djs'] }), provider())).toBeNull();
    expect(audienceReason(doc({ categories: ['djs'] }), provider())).toBe('not_in_audience');
    expect(audienceReason(doc({ categories: ['photographers'] }), { role: 'customer', createdAt: new Date() })).toBe('not_in_audience');
  });

  it('by town or county, case ignored', () => {
    expect(audienceReason(doc({ places: ['kisumu'] }), provider())).toBeNull();
    expect(audienceReason(doc({ places: ['Nairobi', 'Mombasa'] }), provider())).toBe('not_in_audience');
    expect(audienceReason(doc({ places: ['nairobi'] }), { role: 'customer', location: { county: 'Nairobi' }, createdAt: new Date() })).toBeNull();
  });

  it('by a step still to do', () => {
    expect(stepsLeft(provider())).toEqual([]);
    expect(stepsLeft(provider({ payoutDestination: undefined, kyc: {} }))).toEqual(['id', 'payout']);
    expect(audienceReason(doc({ missing: ['payout'] }), provider())).toBe('not_in_audience');
    expect(audienceReason(doc({ missing: ['payout', 'id'] }), provider({ kyc: {} }))).toBeNull();
    expect(audienceReason(doc({ missing: ['area'] }), provider({ location: { coordinates: [0, 0] } }))).toBeNull();
  });

  it('no filters: everyone in the roles', () => {
    expect(audienceReason(doc({}), provider())).toBeNull();
  });
});

describe('invite links', () => {
  let app;
  let ip = 0;
  const signUp = (extra) =>
    request(app)
      .post('/api/v1/auth/register')
      .set('X-Forwarded-For', `10.8.0.${++ip}`)
      .send({ firstName: 'Baraka', lastName: 'Kip', email: `inv${ip}@dumuwaks-test.co.ke`, phoneNumber: `+2547130001${String(ip).padStart(2, '0')}`, password: 'SecurePass123!', role: 'technician', ...extra });

  beforeAll(async () => {
    await db.connect();
    app = express();
    app.set('trust proxy', true);
    app.use(express.json());
    app.use('/api/v1/auth', require('../src/routes/auth.routes'));
  });
  afterAll(() => db.closeDatabase());
  beforeEach(() => User.collection.deleteMany({}));

  it('remembers the provider who invited', async () => {
    const inviter = await db.createTestUser({ role: 'technician' });
    expect((await signUp({ src: 'invite', ref: String(inviter._id) })).status).toBe(201);
    const u = await User.findOne({ email: /^inv/ }).lean();
    expect(u.signupSource).toBe('invite');
    expect(String(u.referredBy)).toBe(String(inviter._id));
  });

  it('ignores a ref that is not an active provider, and never takes "staff" from a link', async () => {
    const customer = await db.createTestUser();
    await signUp({ src: 'invite', ref: String(customer._id) });
    await signUp({ src: 'staff' });
    const rows = await User.find({ email: /^inv/ }).lean();
    expect(rows.map((r) => r.referredBy)).toEqual([undefined, undefined]);
    expect(rows.map((r) => r.signupSource)).toEqual(['invite', undefined]);
  });
});
