/**
 * Request values of the wrong shape or size are refused or neutralised before
 * they reach a query, a pattern, arithmetic or the filesystem.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const { textPattern } = require('../src/utils/textPattern');

let app;
const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' })}` });

beforeAll(async () => {
  await db.connect();
  app = express();
  app.use(express.json());
  app.use('/api/v1/admin', require('../src/routes/admin.routes'));
  app.use('/api/v1/pricing', require('../src/routes/pricing.routes'));
});
afterAll(() => db.closeDatabase());

describe('textPattern', () => {
  it('matches the text literally', () => {
    const re = new RegExp(textPattern('a.b(c'), 'i');
    expect(re.test('A.B(C')).toBe(true);
    expect(re.test('axb(c')).toBe(false);
  });
  it('gives nothing for a non-string, and caps the length', () => {
    expect(textPattern(['x'])).toBe('');
    expect(textPattern({ $gt: '' })).toBe('');
    expect(textPattern('a'.repeat(500)).length).toBe(100);
  });
});

describe('admin user search', () => {
  let admin;
  beforeEach(async () => {
    await User.collection.deleteMany({});
    admin = await db.createTestUser({ role: 'admin', firstName: 'Asha' });
    await User.updateOne({ _id: admin._id }, { $set: { twoFactorEnabled: true } });
    await db.createTestUser({ role: 'customer', firstName: 'Kamau' });
  });

  it('treats pattern characters as text, never as a broken pattern', async () => {
    const res = await request(app).get('/api/v1/admin/users').query({ search: '(((' }).set(as(admin));
    expect(res.status).toBe(200);
    expect(res.body.data.users).toEqual([]);
  });

  it('still finds people by name', async () => {
    const res = await request(app).get('/api/v1/admin/users').query({ search: 'kam' }).set(as(admin));
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).toContain('Kamau');
  });

  it('bounds the page size and ignores an unknown sort field', async () => {
    const res = await request(app).get('/api/v1/admin/users').query({ limit: '100000', sortBy: 'password' }).set(as(admin));
    expect(res.status).toBe(200);
    expect(res.body.data.pagination.limit).toBe(100);
  });
});

describe('service type check', () => {
  it.each([
    [{ serviceCategory: 'plumbing', serviceType: 'x'.repeat(5000) }],
    [{ serviceCategory: 'plumbing', serviceType: ['leak'] }],
    [{ serviceCategory: { a: 1 }, serviceType: 'leak' }],
  ])('refuses %j', async (body) => {
    const res = await request(app).post('/api/v1/pricing/validate-service').send(body);
    expect(res.status).toBe(400);
  });
});

describe('temp-file cleanup', () => {
  it('never deletes a file outside the upload folder', async () => {
    const { cleanupFiles } = require('../src/middleware/upload');
    const outside = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dw-')), 'keep.txt');
    fs.writeFileSync(outside, 'x');
    cleanupFiles([{ path: outside }, { path: path.join(__dirname, '..', 'uploads', '..', 'package.json') }]);
    await new Promise((r) => setTimeout(r, 100));
    expect(fs.existsSync(outside)).toBe(true);
    expect(fs.existsSync(path.join(__dirname, '..', 'package.json'))).toBe(true);
  });
});

describe('escrow milestone index', () => {
  it.each([-1, 1.5, 99])('refuses index %p', async (idx) => {
    const Escrow = require('../src/models/Escrow');
    jest.spyOn(Escrow, 'findById').mockResolvedValue({ milestones: [{ status: 'pending' }] });
    const { releaseMilestone } = require('../src/services/escrow.service');
    await expect(releaseMilestone('x', idx, 'y')).rejects.toThrow('Milestone not found');
    jest.restoreAllMocks();
  });
});
