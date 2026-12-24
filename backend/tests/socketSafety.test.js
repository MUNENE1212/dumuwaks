/**
 * No socket event may take the server down, whatever its payload, and the
 * queue position is only for the booking's own people.
 *
 * In production an uncaught exception or an unhandled rejection ends the
 * process (server.js), so a listener must never throw, whatever it is sent.
 */
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');
const { io: Client } = require('socket.io-client');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const Booking = require('../src/models/Booking');
const socketConfig = require('../src/config/socket');
const lifecycle = require('../src/config/lifecycle');

let server;
let url;
let open = [];
const crashes = [];
const onCrash = (e) => crashes.push(String(e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e));
const token = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const connect = (u) =>
  new Promise((resolve, reject) => {
    const c = Client(url, { auth: { token: token(u) }, transports: ['websocket'], forceNew: true, reconnection: false });
    c.on('connect', () => resolve(c));
    c.on('connect_error', reject);
    open.push(c);
  });
const reply = (c, event, ms = 400) => new Promise((resolve) => {
  const t = setTimeout(() => resolve(null), ms);
  c.once(event, (d) => { clearTimeout(t); resolve(d); });
});

beforeAll(async () => {
  await db.connect();
  process.on('uncaughtException', onCrash);
  process.on('unhandledRejection', onCrash);
  server = http.createServer(express());
  socketConfig.initializeSocket(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  process.off('uncaughtException', onCrash);
  process.off('unhandledRejection', onCrash);
  socketConfig.getIO().close();
  await new Promise((r) => server.close(r));
  await db.closeDatabase();
});
beforeEach(async () => {
  crashes.length = 0;
  await Promise.all([User.collection.deleteMany({}), Booking.collection.deleteMany({})]);
});
afterEach(() => {
  open.forEach((c) => c.close());
  open = [];
});

it('every event the server listens for survives missing, null and wrong-type payloads', async () => {
  const tech = await db.createTestUser({ role: 'technician' });
  const admin = await db.createTestUser({ role: 'admin' });
  for (const who of [tech, admin]) {
    const c = await connect(who);
    await wait(100);
    const [serverSide] = await socketConfig.getIO().in(String(who._id)).fetchSockets();
    // The real list, read from the server, so a new handler is covered without editing this test
    const names = socketConfig.getIO().sockets.sockets.get(serverSide.id).eventNames().filter((e) => typeof e === 'string' && e !== 'disconnect' && e !== 'disconnecting' && e !== 'error');
    expect(names.length).toBeGreaterThan(20);
    for (const event of names) {
      for (const payload of [undefined, null, 42, 'x', {}, []]) {
        if (payload === undefined) c.emit(event);
        else c.emit(event, payload);
      }
    }
    await wait(1500);
    expect(c.connected).toBe(true);
  }
  expect(crashes).toEqual([]);
});

it('queue position: the customer gets it; a stranger gets an error and no room', async () => {
  const customer = await db.createTestUser({ role: 'customer' });
  const tech = await db.createTestUser({ role: 'technician' });
  const stranger = await db.createTestUser({ role: 'customer' });
  const booking = await Booking.collection.insertOne({
    bookingNumber: 'BK2612250001', customer: customer._id, technician: tech._id, status: 'accepted', createdAt: new Date(),
  });
  const id = String(booking.insertedId);

  const s = await connect(stranger);
  const deny = reply(s, 'queue:error');
  const leak = reply(s, 'queue:position_update');
  s.emit('queue:subscribe', { bookingId: id });
  expect(await deny).toMatchObject({ error: expect.any(String) });
  expect(await leak).toBeNull();
  const [strangerSide] = await socketConfig.getIO().in(String(stranger._id)).fetchSockets();
  expect(strangerSide.rooms.has(`queue:${id}`)).toBe(false);

  const c = await connect(customer);
  const got = reply(c, 'queue:position_update');
  c.emit('queue:subscribe', { bookingId: id });
  expect(await got).toMatchObject({ bookingId: id, position: 1 });
  expect(crashes).toEqual([]);
});

it('a technician going online is saved and confirmed (getIO was undefined in that service)', async () => {
  const tech = await db.createTestUser({ role: 'technician' });
  const onlooker = await connect(await db.createTestUser({ role: 'customer' }));
  const c = await connect(tech);
  const failed = reply(c, 'availability:error');
  const done = reply(c, 'availability:updated');
  const seen = reply(onlooker, 'availability:changed');
  c.emit('availability:update', { status: 'online' });
  expect(await done).not.toBeNull();
  // Everyone may see who is available; not which booking they are on
  const broadcast = await seen;
  expect(broadcast).toMatchObject({ technicianId: String(tech._id), status: 'online' });
  expect(broadcast).not.toHaveProperty('currentBookingId');
  expect(await failed).toBeNull();
  expect((await User.findById(tech._id).lean()).availability.status).toBe('online');
  expect(crashes).toEqual([]);
});

it('during a deploy the old process stops its timers and does not mark people offline', async () => {
  const tech = await db.createTestUser({ role: 'technician' });
  const c = await connect(tech);
  const done = reply(c, 'availability:updated');
  c.emit('availability:update', { status: 'online' });
  expect(await done).not.toBeNull();
  expect(lifecycle._timers.size).toBeGreaterThan(0); // the handlers' intervals are registered

  lifecycle.beginShutdown();
  try {
    expect(lifecycle._timers.size).toBe(0);
    c.close(); // as when the old process drops its connections
    await wait(800);
    // They are reconnecting to the new process, not going offline
    expect((await User.findById(tech._id).lean()).availability.status).toBe('online');
  } finally {
    lifecycle._reset();
  }
  expect(crashes).toEqual([]);
});
