/** Misconduct reports: filing, the staff queue, suspensions in one transaction, and never naming the reporter. */
process.env.CLOUDINARY_CLOUD_NAME = 'dwtest';
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const Report = require('../src/models/Report');
const Booking = require('../src/models/Booking');
const AdminAudit = require('../src/models/AdminAudit');
const socket = require('../src/config/socket');

const URL = '/api/v1/reports';
let app;
let customer;
let fundi;
let other;
let support;
let admin;
const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' })}` });
const WHAT = 'He took the deposit and switched his phone off for three days.';
const file = (who, over = {}) => request(app).post(URL).set(as(who)).send({ targetUser: String(fundi._id), category: 'fraud', description: WHAT, ...over });
const move = (who, id, body) => request(app).patch(`${URL}/${id}`).set(as(who)).send(body);
const reviewing = async (id) => expect((await move(support, id, { status: 'reviewing' })).status).toBe(200);
const pic = (owner) => `https://res.cloudinary.com/dwtest/image/upload/v17/reports/${owner._id}/abc123.jpg`;
/** Everything the reported person can fetch about themselves, as one string. */
const targetCanSee = async (who) => {
  const out = [];
  for (const path of [`${URL}/mine`, '/api/v1/auth/me', '/api/v1/notifications']) {
    const r = await request(app).get(path).set(as(who));
    out.push(JSON.stringify(r.body));
  }
  out.push(JSON.stringify(await require('../src/models/Notification').find({ recipient: who._id }).lean()));
  return out.join('\n');
};

beforeAll(async () => {
  await db.connect();
  const hello = await mongoose.connection.db.admin().command({ hello: 1 });
  if (!hello.setName) throw new Error('These tests need a replica set (transactions). Start Mongo with --replSet.');
  await Report.createIndexes();
  app = express();
  app.use(express.json());
  app.use(URL, require('../src/routes/reports.routes'));
  app.use('/api/v1/auth', require('../src/routes/auth.routes'));
  app.use('/api/v1/notifications', require('../src/routes/notification.routes'));
});
afterAll(() => db.closeDatabase());
beforeEach(async () => {
  await Promise.all([User.collection.deleteMany({}), Report.deleteMany({}), Booking.collection.deleteMany({}), AdminAudit.collection.deleteMany({})]);
  customer = await db.createTestUser({ role: 'customer', email: 'wanjiku@example.com', firstName: 'Wanjiku' });
  fundi = await db.createTestUser({ role: 'technician', email: 'fundi@example.com' });
  other = await db.createTestUser({ role: 'customer', email: 'other@example.com' });
  support = await db.createTestUser({ role: 'support', email: 'support@example.com' });
  admin = await db.createTestAdmin();
  await User.updateOne({ _id: admin._id }, { $set: { twoFactorEnabled: true } });
});

describe('filing', () => {
  it('two reports at the same moment make one; the repeat gets the same report back with 200', async () => {
    const [a, b] = await Promise.all([file(customer), file(customer)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(String(a.body.data._id)).toBe(String(b.body.data._id));
    expect(await Report.countDocuments()).toBe(1);
    // A different kind of problem is a separate report
    expect((await file(customer, { category: 'harassment' })).status).toBe(201);
  });

  it('a closed report does not block a new one', async () => {
    const { body } = await file(customer);
    await reviewing(body.data._id);
    expect((await move(support, body.data._id, { status: 'dismissed', note: 'Paid back, both agree.' })).status).toBe(200);
    expect((await file(customer)).status).toBe(201);
  });

  it('refuses yourself, a booking or chat that is not between you both, short text, and staff filing', async () => {
    expect((await file(customer, { targetUser: String(customer._id) })).body.code).toBe('SELF');
    const theirs = await Booking.collection.insertOne({ customer: other._id, technician: fundi._id, status: 'accepted', bookingNumber: 'BK-1' });
    expect((await file(customer, { booking: String(theirs.insertedId) })).body.code).toBe('NOT_YOUR_BOOKING');
    const ours = await Booking.collection.insertOne({ customer: customer._id, technician: fundi._id, status: 'accepted', bookingNumber: 'BK-2' });
    expect((await file(customer, { booking: String(ours.insertedId) })).status).toBe(201);
    const chat = await require('../src/models/Conversation').collection.insertOne({ participants: [{ user: other._id }, { user: fundi._id }] });
    expect((await file(customer, { category: 'harassment', conversation: String(chat.insertedId) })).body.code).toBe('NOT_YOUR_CHAT');
    expect((await file(customer, { category: 'other', description: 'too short' })).status).toBe(400);
    expect((await file(support)).status).toBe(403);
  });

  it('evidence: only photos this person uploaded to our own folder', async () => {
    for (const url of [
      'https://evil.example.com/x.jpg',
      'https://res.cloudinary.com/someoneelse/image/upload/v1/reports/x/abc.jpg',
      pic(other),
      `${pic(customer)}?x=https://evil.example.com`,
      'javascript:alert(1)',
    ]) {
      expect((await file(customer, { evidenceUrls: [url] })).body.code).toBe('BAD_EVIDENCE');
    }
    expect((await file(customer, { evidenceUrls: [pic(customer), pic(customer)] })).status).toBe(201);
    expect((await Report.findOne()).evidenceUrls).toHaveLength(1);
    expect((await file(customer, { category: 'other', evidenceUrls: Array(6).fill(pic(customer)) })).status).toBe(400);
  });

  it('staff hear of a new report with its id and kind only', async () => {
    const emit = jest.spyOn(socket, 'emitToStaff').mockImplementation(() => {});
    const { body } = await file(customer);
    expect(emit).toHaveBeenCalledWith('report:new', { id: String(body.data._id), category: 'fraud' });
  });
});

describe('who may do what', () => {
  it('the queue and moves are for support and admin only', async () => {
    const { body } = await file(customer);
    for (const who of [customer, fundi]) {
      expect((await request(app).get(URL).set(as(who))).status).toBe(403);
      expect((await move(who, body.data._id, { status: 'reviewing' })).status).toBe(403);
    }
    const q = await request(app).get(`${URL}?status=open&category=fraud`).set(as(support));
    expect(q.status).toBe(200);
    expect(q.body).toMatchObject({ count: 1, total: 1, page: 1, pages: 1 });
    expect(q.body.data[0].reporter.firstName).toBe('Wanjiku'); // staff need to know who to call
  });

  it('moves go open → reviewing → actioned or dismissed, and closing needs a note', async () => {
    const { body } = await file(customer);
    const rid = body.data._id;
    expect((await move(support, rid, { status: 'actioned', note: 'skipping review' })).body.code).toBe('BAD_MOVE');
    await reviewing(rid);
    expect((await move(support, rid, { status: 'dismissed' })).body.code).toBe('NOTE');
    expect((await move(support, rid, { status: 'dismissed', note: 'Talked to both, sorted.' })).status).toBe(200);
    expect((await move(support, rid, { status: 'actioned', note: 'again' })).body.code).toBe('BAD_MOVE');
  });

  it('support may suspend but not ban; an admin may ban', async () => {
    const { body } = await file(customer);
    await reviewing(body.data._id);
    expect((await move(support, body.data._id, { status: 'actioned', note: 'Took deposits, no show.', enforce: 'banned' })).body.code).toBe('ADMIN_ONLY');
    expect((await User.findById(fundi._id)).status).toBe('active');
    expect((await move(admin, body.data._id, { status: 'actioned', note: 'Took deposits, no show.', enforce: 'banned' })).status).toBe(200);
    expect((await User.findById(fundi._id)).status).toBe('banned');
  });

  it('nobody acts on staff, or on a report they are part of', async () => {
    const { body } = await file(customer, { targetUser: String(support._id), category: 'harassment' });
    expect((await move(support, body.data._id, { status: 'reviewing' })).body.code).toBe('YOUR_OWN');
    expect((await Report.findById(body.data._id)).status).toBe('open');
    expect((await move(admin, body.data._id, { status: 'reviewing' })).status).toBe(200);
    expect((await move(admin, body.data._id, { status: 'actioned', note: 'Rude on the phone.', enforce: 'suspended' })).body.code).toBe('STAFF');
    expect((await User.findById(support._id)).status).toBe('active');
  });
});

describe('suspending', () => {
  it('report, account and audit change together; the person is logged out and their socket dropped', async () => {
    const drop = jest.spyOn(socket, 'disconnectUser').mockImplementation(() => {});
    const live = await Booking.collection.insertOne({ customer: other._id, technician: fundi._id, status: 'accepted', bookingNumber: 'BK-7' });
    const { body } = await file(customer);
    await reviewing(body.data._id);
    const before = as(fundi);
    expect((await request(app).get('/api/v1/auth/me').set(before)).status).toBe(200);
    const res = await move(support, body.data._id, { status: 'actioned', note: 'Three customers, same story.', enforce: 'suspended' });
    expect(res.status).toBe(200);
    expect(res.body.data.openBookings.map((b) => String(b._id))).toEqual([String(live.insertedId)]);
    expect((await Booking.collection.findOne({ _id: live.insertedId })).status).toBe('accepted'); // not cancelled for them
    expect(drop).toHaveBeenCalledWith(fundi._id);
    expect([401, 403]).toContain((await request(app).get('/api/v1/auth/me').set(before)).status);
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'fundi@example.com', password: 'TestPassword123!' });
    expect([401, 403]).toContain(login.status);
    expect(login.body.token).toBeUndefined();
    const audit = await AdminAudit.findOne({ action: 'report.actioned' }).lean();
    expect(audit).toMatchObject({ actor: support._id, target: fundi._id, detail: { from: 'active', to: 'suspended', category: 'fraud' } });
  });

  it('when the audit write fails, nothing changes', async () => {
    const { body } = await file(customer);
    await reviewing(body.data._id);
    jest.spyOn(AdminAudit, 'create').mockImplementationOnce(() => Promise.reject(new Error('disk full')));
    expect((await move(support, body.data._id, { status: 'actioned', note: 'Three customers, same story.', enforce: 'suspended' })).status).toBe(500);
    expect((await User.findById(fundi._id)).status).toBe('active');
    const r = await Report.findById(body.data._id);
    expect(r.status).toBe('reviewing');
    expect(r.openKey).toBeTruthy();
  });

  it('two staff closing at once: one wins', async () => {
    const { body } = await file(customer);
    await reviewing(body.data._id);
    const res = await Promise.all([
      move(support, body.data._id, { status: 'dismissed', note: 'Sorted on the phone.' }),
      move(admin, body.data._id, { status: 'actioned', note: 'Banned for fraud.', enforce: 'banned' }),
    ]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await AdminAudit.countDocuments({ action: { $in: ['report.actioned', 'report.dismissed'] } })).toBe(1);
  });
});

describe('privacy', () => {
  it('the reported person never learns who reported them; the reporter hears the outcome without staff names', async () => {
    const { body } = await file(customer, { category: 'quality', description: 'Wanjiku says the tiles came loose within a week.' });
    await reviewing(body.data._id);
    await move(support, body.data._id, { status: 'actioned', note: 'Support Person called him; redo agreed.' });
    await new Promise((r) => setTimeout(r, 100)); // the reporter's notification is not awaited
    const seen = await targetCanSee(fundi);
    for (const secret of ['Wanjiku', 'wanjiku@example.com', String(customer._id), String(body.data._id), 'tiles']) expect(seen).not.toContain(secret);

    const mine = await request(app).get(`${URL}/mine`).set(as(customer));
    expect(mine.body.data[0]).toMatchObject({ status: 'actioned', category: 'quality' });
    expect(JSON.stringify(mine.body)).not.toMatch(/Support Person|redo agreed|handledBy|resolutionNote|support@example.com/);
    const told = await require('../src/models/Notification').findOne({ recipient: customer._id, type: 'report_closed' }).lean();
    expect(told.body).toMatch(/acted on it/);
  });
});
