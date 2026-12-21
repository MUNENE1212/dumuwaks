/**
 * The chat, tested with real sockets: two people in a conversation (one on
 * two devices) and a third who is not. The third must receive nothing and
 * change nothing.
 */
const http = require('http');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { io: Client } = require('socket.io-client');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const Conversation = require('../src/models/Conversation');
const Message = require('../src/models/Message');
const Booking = require('../src/models/Booking');
const socketConfig = require('../src/config/socket');

let server;
let url;
let app;
let amina; // customer
let baraka; // technician on Amina's booking
let chege; // a stranger
let staff;
let conv;
let booking;
let open = [];
const token = (u) => jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' });
const as = (u) => ({ Authorization: `Bearer ${token(u)}` });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const connect = (u) =>
  new Promise((resolve, reject) => {
    const c = Client(url, { auth: { token: token(u) }, transports: ['websocket'], forceNew: true, reconnection: false });
    c.on('connect', () => resolve(c));
    c.on('connect_error', reject);
    open.push(c);
  });
/** Everything `client` hears of `event` during `ms` after running `act`. */
const hears = async (client, event, act, ms = 300) => {
  const got = [];
  const f = (d) => got.push(d);
  client.on(event, f);
  await act();
  await wait(ms);
  client.off(event, f);
  return got;
};
const join = async (c, id) => {
  c.emit('join_conversation', String(id));
  await wait(150);
};
const send = (who, text = 'Habari', c = conv) => request(app).post('/api/v1/messages').set(as(who)).send({ conversation: String(c._id), type: 'text', text });
const unread = async (who, c = conv) => (await Conversation.findById(c._id).lean()).participants.find((p) => String(p.user) === String(who._id)).unreadCount;

beforeAll(async () => {
  await db.connect();
  app = express();
  app.use(express.json());
  app.use('/api/v1/messages', require('../src/routes/message.routes'));
  app.use('/api/v1/conversations', require('../src/routes/conversation.routes'));
  server = http.createServer(app);
  socketConfig.initializeSocket(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}`;
});
afterAll(async () => {
  socketConfig.getIO().close();
  await new Promise((r) => server.close(r));
  await db.closeDatabase();
});
beforeEach(async () => {
  await Promise.all([User.collection.deleteMany({}), Conversation.collection.deleteMany({}), Message.collection.deleteMany({}), Booking.collection.deleteMany({})]);
  amina = await db.createTestUser({ role: 'customer', firstName: 'Amina' });
  baraka = await db.createTestUser({ role: 'technician', firstName: 'Baraka' });
  chege = await db.createTestUser({ role: 'customer', firstName: 'Chege' });
  staff = await db.createTestUser({ role: 'support', firstName: 'Desk' });
  const b = await Booking.collection.insertOne({ customer: amina._id, technician: baraka._id, status: 'accepted', bookingNumber: `BK-${Date.now()}` });
  booking = { _id: b.insertedId };
  conv = await Conversation.create({ type: 'booking', booking: booking._id, participants: [{ user: amina._id }, { user: baraka._id }] });
});
afterEach(async () => {
  open.forEach((c) => c.disconnect());
  open = [];
  await wait(50);
});

describe('a stranger changes nothing', () => {
  let a;
  let x;
  beforeEach(async () => {
    [a, x] = await Promise.all([connect(amina), connect(chege)]);
    await join(a, conv._id);
  });

  it.each([
    ['typing', 'user_typing'],
    ['stop_typing', 'user_stop_typing'],
    ['typing:start', 'typing:start'],
    ['typing:stop', 'typing:stop'],
    ['presence:update', 'presence:update'],
    ['voice:upload_start', 'voice:upload_start'],
    ['voice:upload_complete', 'voice:upload_complete'],
  ])('%s from outside the conversation reaches nobody', async (sent, heard) => {
    expect(await hears(a, heard, () => x.emit(sent, { conversationId: String(conv._id), status: 'online' }))).toEqual([]);
  });

  it('cannot make a message vanish from other screens', async () => {
    const m = await Message.create({ conversation: conv._id, sender: baraka._id, type: 'text', text: 'Nitafika saa nane' });
    expect(await hears(a, 'message:deleted', () => x.emit('message:deleted', { messageId: String(m._id), conversationId: String(conv._id), deleteForEveryone: true }))).toEqual([]);
  });

  it('cannot show a false technician position', async () => {
    a.emit('subscribe_booking', String(booking._id));
    await wait(150);
    expect(await hears(a, 'technician_location', () => x.emit('update_location', { bookingId: String(booking._id), location: { lat: -1.3, lng: 36.8 } }))).toEqual([]);
  });

  it('cannot mark someone else’s conversation read', async () => {
    await send(baraka);
    const res = await request(app).put('/api/v1/messages/mark-read').set(as(chege)).send({ conversation: String(conv._id) });
    expect(res.status).toBe(403);
    expect((await Message.findOne().lean()).readBy).toEqual([]);
    expect(await unread(amina)).toBe(1);
  });

  it('cannot read or react to messages (message:read and message:react check membership)', async () => {
    const m = await Message.create({ conversation: conv._id, sender: baraka._id, type: 'text', text: 'Sawa' });
    x.emit('message:read', { messageId: String(m._id), conversationId: String(conv._id) });
    x.emit('message:react', { messageId: String(m._id), emoji: '👍' });
    await wait(250);
    const after = await Message.findById(m._id).lean();
    expect(after.readBy).toEqual([]);
    expect(after.reactions).toEqual([]);
  });

  it('cannot open a conversation with someone they have no booking with', async () => {
    const res = await request(app).post('/api/v1/conversations').set(as(chege)).send({ type: 'direct', participants: [String(amina._id)] });
    expect(res.status).toBe(403);
    // Staff can always reach someone
    expect((await request(app).post('/api/v1/conversations').set(as(staff)).send({ type: 'support', participants: [String(chege._id)] })).status).toBe(201);
    // People on a booking together can
    expect([200, 201]).toContain((await request(app).post('/api/v1/conversations').set(as(amina)).send({ type: 'direct', participants: [String(baraka._id)] })).status);
  });
});

describe('editing', () => {
  it('an edit goes to the message’s own conversation, not the one the client names', async () => {
    const other = await Conversation.create({ type: 'direct', participants: [{ user: baraka._id }, { user: chege._id }] });
    const m = await Message.create({ conversation: conv._id, sender: baraka._id, type: 'text', text: 'Bei ni 2000' });
    const [a, b, x] = await Promise.all([connect(amina), connect(baraka), connect(chege)]);
    await Promise.all([join(a, conv._id), join(x, other._id)]);
    const seenByX = hears(x, 'message:edited', async () => {}, 400);
    const seenByA = await hears(a, 'message:edited', () => b.emit('message:edited', { messageId: String(m._id), conversationId: String(other._id), newText: 'Bei ni 2500' }));
    expect(await seenByX).toEqual([]);
    expect(seenByA).toHaveLength(1);
  });
});

describe('sending limits', () => {
  it('20 messages a minute; the 21st is refused with a clear message', async () => {
    for (let i = 0; i < 20; i += 1) expect((await send(amina, `m${i}`)).status).toBe(201);
    const res = await send(amina, 'one more');
    expect(res.status).toBe(429);
    expect(res.body.message).toMatch(/wait/i);
    expect((await send(baraka, 'mine still goes')).status).toBe(201);
  });

  it('10 new conversations an hour', async () => {
    const codes = [];
    for (let i = 0; i < 11; i += 1) {
      codes.push((await request(app).post('/api/v1/conversations').set(as(staff)).send({ type: 'support', participants: [String((await db.createTestUser({ role: 'customer' }))._id)] })).status);
    }
    expect(codes.slice(0, 10).every((c) => c === 201)).toBe(true);
    expect(codes[10]).toBe(429);
  });
});

describe('unread counts and read state', () => {
  it('ten messages at once are all counted', async () => {
    await Promise.all(Array.from({ length: 10 }, (_, i) => send(baraka, `m${i}`)));
    expect(await unread(amina)).toBe(10);
    expect(await unread(baraka)).toBe(0);
  });

  it('reading on the phone clears the count on the laptop, and it survives a reload', async () => {
    await send(baraka);
    await send(baraka);
    const [phone, laptop, b] = await Promise.all([connect(amina), connect(amina), connect(baraka)]);
    const toLaptop = hears(laptop, 'conversation:marked_read', async () => {}, 400);
    const toSender = await hears(b, 'conversation:read', () => phone.emit('conversation:mark_read', { conversationId: String(conv._id) }));
    expect(await toLaptop).toEqual([expect.objectContaining({ conversationId: String(conv._id) })]);
    expect(toSender).toHaveLength(1);
    expect(await unread(amina)).toBe(0);
  });

  it('the app’s own join event works', async () => {
    const a = await connect(amina);
    a.emit('conversation:join', String(conv._id));
    await wait(150);
    expect(await hears(a, 'message:new', () => send(baraka))).toHaveLength(1);
  });
});

describe('presence', () => {
  it('closing one tab does not mark someone offline while their phone is connected', async () => {
    const [tab, phone] = await Promise.all([connect(amina), connect(amina)]);
    await wait(100);
    tab.disconnect();
    await wait(200);
    expect((await User.findById(amina._id).lean()).isOnline).toBe(true);
    phone.disconnect();
    await wait(200);
    expect((await User.findById(amina._id).lean()).isOnline).toBe(false);
  });
});

describe('membership changes take effect at once', () => {
  it('someone removed from a group stops receiving it', async () => {
    const group = await Conversation.create({ type: 'group', name: 'Site', participants: [{ user: staff._id, role: 'admin' }, { user: amina._id }, { user: chege._id }] });
    const x = await connect(chege);
    await join(x, group._id);
    expect((await request(app).delete(`/api/v1/conversations/${group._id}/participants/${chege._id}`).set(as(staff))).status).toBe(200);
    expect(await hears(x, 'message:new', () => send(amina, 'without Chege', group))).toEqual([]);
  });

  it('an ordinary member cannot remove someone else', async () => {
    const group = await Conversation.create({ type: 'group', name: 'Site', participants: [{ user: staff._id, role: 'admin' }, { user: amina._id }, { user: chege._id }] });
    expect((await request(app).delete(`/api/v1/conversations/${group._id}/participants/${chege._id}`).set(as(amina))).status).toBe(403);
  });

  it('someone suspended cannot send over a socket they already had', async () => {
    const [a, b] = await Promise.all([connect(amina), connect(baraka)]);
    await join(a, conv._id);
    await join(b, conv._id);
    await User.updateOne({ _id: baraka._id }, { $set: { status: 'suspended' } });
    expect(await hears(a, 'typing:start', () => b.emit('typing:start', { conversationId: String(conv._id) }))).toEqual([]);
  });
});
