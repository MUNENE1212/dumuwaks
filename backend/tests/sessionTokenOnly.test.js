/**
 * Only a session token opens a session. The short-lived token handed out
 * between the password and the 2FA code, and the signed ID-photo link, are
 * signed with the same secret but must not pass protect, optionalAuth or the
 * socket handshake.
 */
const express = require('express');
const http = require('http');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { io: Client } = require('socket.io-client');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const { protect, optionalAuth } = require('../src/middleware/auth');

const secret = () => process.env.JWT_SECRET;
let app;
let user;

beforeAll(async () => {
  await db.connect();
  app = express();
  app.get('/private', protect, (req, res) => res.json({ id: String(req.user._id) }));
  app.get('/public', optionalAuth, (req, res) => res.json({ user: req.user ? String(req.user._id) : null }));
});
afterAll(() => db.closeDatabase());
beforeEach(async () => {
  await User.collection.deleteMany({});
  user = await db.createTestUser({ role: 'admin' });
  await User.updateOne({ _id: user._id }, { $set: { twoFactorEnabled: true } });
});

const pending2FA = () => jwt.sign({ id: user._id, requires2FA: true }, secret(), { expiresIn: '10m' });
const photoLink = () => jwt.sign({ id: user._id, c: 'x', f: 'front', s: 'y', use: 'id-photo' }, secret(), { expiresIn: '5m' });
const session = () => jwt.sign({ id: user._id }, secret(), { expiresIn: '1h' });

it('a session token opens a session', async () => {
  const res = await request(app).get('/private').set('Authorization', `Bearer ${session()}`);
  expect(res.status).toBe(200);
  expect(res.body.id).toBe(String(user._id));
});

it.each([['the 2FA pending token', pending2FA], ['an ID-photo link token', photoLink]])('%s is refused by protect', async (_n, make) => {
  const res = await request(app).get('/private').set('Authorization', `Bearer ${make()}`);
  expect(res.status).toBe(401);
});

it('the 2FA pending token gives no user to optionalAuth', async () => {
  const res = await request(app).get('/public').set('Authorization', `Bearer ${pending2FA()}`);
  expect(res.body.user).toBeNull();
});

it('a token signed another way is refused', async () => {
  const other = jwt.sign({ id: user._id }, secret(), { algorithm: 'HS512', expiresIn: '1h' });
  const res = await request(app).get('/private').set('Authorization', `Bearer ${other}`);
  expect(res.status).toBe(401);
});

it('the socket handshake refuses the 2FA pending token and accepts a session', async () => {
  const server = http.createServer();
  require('../src/config/socket').initializeSocket(server);
  await new Promise((r) => server.listen(0, r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const attempt = (token) => new Promise((resolve) => {
    const c = Client(url, { auth: { token }, transports: ['websocket'], reconnection: false });
    c.on('connect', () => { c.close(); resolve('connected'); });
    c.on('connect_error', () => { c.close(); resolve('refused'); });
  });
  try {
    expect(await attempt(pending2FA())).toBe('refused');
    expect(await attempt(session())).toBe('connected');
  } finally {
    require('../src/config/socket').getIO().close();
    await new Promise((r) => server.close(r));
  }
});
