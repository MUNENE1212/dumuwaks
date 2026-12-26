/**
 * The public provider directory (GET /api/v1/public/technicians): who is
 * listed, what of them is shown, and the filters visitors use.
 */
const express = require('express');
const request = require('supertest');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const ServiceCategory = require('../src/models/ServiceCategory');

let app;
beforeAll(async () => {
  await db.connect();
  app = express();
  app.use('/api/v1/public', require('../src/routes/public.routes'));
});
afterAll(() => db.closeDatabase());
beforeEach(async () => {
  await Promise.all([User, ServiceCategory].map((m) => m.collection.deleteMany({})));
  await ServiceCategory.collection.insertMany(
    ['photographers', 'tutors'].map((slug) => ({ slug, name: slug, displayName: slug, description: slug, isActive: true, tags: [] }))
  );
});

const provider = (extra = {}) =>
  db.createTestUser({
    role: 'technician',
    isEmailVerified: true,
    location: { type: 'Point', coordinates: [34.76, -0.09], city: 'Kisumu', county: 'Kisumu' },
    skills: [{ name: 'Wedding photography', category: 'photographers', yearsOfExperience: 4 }],
    ...extra,
  });
const list = (q = '') => request(app).get(`/api/v1/public/technicians${q}`);

it('lists active providers with a proven email, and nobody else', async () => {
  const shown = await provider({ providerTitle: 'Photographer' });
  await provider({ isEmailVerified: false });
  await provider({ status: 'suspended' });
  await provider({ deletedAt: new Date() });
  await db.createTestUser({ role: 'customer', isEmailVerified: true });
  await db.createTestUser({ role: 'support', isEmailVerified: true });

  const res = await list();
  expect(res.status).toBe(200);
  expect(res.body.data.technicians.map((t) => t._id)).toEqual([String(shown._id)]);
  expect(res.body.data.matching).toBe(1);
  expect(res.body.data.technicians[0].providerTitle).toBe('Photographer');
});

it('shows public fields only', async () => {
  await provider();
  const [t] = (await list()).body.data.technicians;
  for (const k of ['email', 'phoneNumber', 'kyc', 'notificationPreferences', 'payoutDestination', 'password', 'status']) {
    expect(t[k]).toBeUndefined();
  }
  expect(t.verification).toEqual({ isVerified: false, verifiedAt: null });
  expect(t.location).toEqual({ city: 'Kisumu', county: 'Kisumu' }); // no map point, no street
  expect(t.lastLogin).toBeUndefined();
  expect(t.lastActive).toBeUndefined();
});

it('filters by kind of work and by town or county', async () => {
  await provider();
  await provider({ skills: [{ name: 'Tuition', category: 'tutors', yearsOfExperience: 2 }], location: { type: 'Point', coordinates: [36.8, -1.28], city: 'Westlands', county: 'Nairobi' } });
  expect((await list('?serviceCategory=tutors')).body.data.technicians).toHaveLength(1);
  expect((await list('?location=nairobi')).body.data.technicians).toHaveLength(1);
  expect((await list('?location=kisumu&serviceCategory=photographers')).body.data.technicians).toHaveLength(1);
  expect((await list('?location=Mombasa')).body.data.technicians).toHaveLength(0);
});

it('pages, with a bounded page size; odd parameters are ignored', async () => {
  for (let i = 0; i < 3; i++) await provider();
  const one = await list('?limit=2&page=1');
  expect(one.body.data.technicians).toHaveLength(2);
  expect(one.body.data.pages).toBe(2);
  expect((await list('?limit=2&page=2')).body.data.technicians).toHaveLength(1);
  expect((await list('?limit=100000')).status).toBe(200);
  const odd = await list('?serviceCategory[$ne]=x&location[$gt]=');
  expect(odd.status).toBe(200);
  expect(odd.body.data.technicians).toHaveLength(3);
});
