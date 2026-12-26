/**
 * The staff inbox. The root helper is a fake runner recording what would
 * reach it; the helper itself is tested against real Dovecot in scripts/mail/test/.
 */
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('./utils/dbHandler');
const User = require('../src/models/User');
const SupportTicket = require('../src/models/SupportTicket');
const AdminAudit = require('../src/models/AdminAudit');
const inbox = require('../src/services/mail/inbox');
const mailctl = require('../src/services/mail/mailctl');

let app;
let calls;
const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' })}` });

const MESSAGE = {
  ok: true, uid: 7, size: 900, seen: false, subject: 'Booking help', text: 'Habari, my fundi did not come.',
  from: { name: 'Wanjiru', email: 'wanjiru@example.com' }, replyTo: [], to: [], cc: [], attachments: [],
  messageId: '<abc@example.com>', references: [],
};

beforeAll(async () => {
  await db.connect();
  app = express();
  app.set('trust proxy', true);
  app.use(express.json());
  app.use('/api/v1/mail/inbox', require('../src/routes/inbox.routes'));
  mailctl._setRunner(async () => ({ code: 0, stderr: '', stdout: JSON.stringify({ ok: true, mailboxes: [{ address: 'support@dumuwaks.co.ke' }, { address: 'admin@dumuwaks.co.ke' }, { address: 'noreply@dumuwaks.co.ke' }, { address: 'sue@dumuwaks.co.ke' }] }) }));
});
afterAll(async () => {
  inbox._setRunner(null);
  mailctl._setRunner(null);
  await db.closeDatabase();
});
beforeEach(async () => {
  await Promise.all([User.collection.deleteMany({}), SupportTicket.collection.deleteMany({}), AdminAudit.collection.deleteMany({})]);
  calls = [];
  inbox._setRunner(async (argv, stdin) => {
    calls.push({ argv, stdin });
    const out = {
      folders: { ok: true, folders: [{ name: 'INBOX', messages: 3, unseen: 2 }, { name: 'Sent', messages: 1, unseen: 0 }] },
      list: { ok: true, total: 1, page: 1, pages: 1, messages: [{ uid: 7, subject: 'Booking help' }] },
      read: MESSAGE,
      flag: { ok: true },
      move: { ok: true },
      send: { ok: true, messageId: '<x@dumuwaks.co.ke>', to: ['wanjiru@example.com'], cc: [], savedToSent: true },
      attachment: { ok: true, name: 'quote<script>.html', type: 'text/html', data: Buffer.from('<script>x</script>').toString('base64') },
    }[argv[0]];
    return { code: 0, stderr: '', stdout: JSON.stringify(out) };
  });
});

const staff = (role, email) =>
  db.createTestUser({ role, email: email || `${role}${Date.now()}@example.com`, ...(role === 'admin' ? { twoFactorEnabled: true } : {}) });

describe('who opens which mailbox', () => {
  it('support: support@ and their own @dumuwaks.co.ke mailbox; admin: all', async () => {
    const sue = await staff('support', 'sue@dumuwaks.co.ke');
    const res = await request(app).get('/api/v1/mail/inbox').set(as(sue));
    expect(res.status).toBe(200);
    expect(res.body.data.mailboxes.map((m) => m.local)).toEqual(['support', 'sue']);
    expect(res.body.data.mailboxes[0].unseen).toBe(2);
    const admin = await staff('admin');
    const all = await request(app).get('/api/v1/mail/inbox').set(as(admin));
    expect(all.body.data.mailboxes.map((m) => m.local).sort()).toEqual(['admin', 'noreply', 'sue', 'support']);
  });

  it('support cannot open admin@; customers and providers cannot open any', async () => {
    const sue = await staff('support');
    expect((await request(app).get('/api/v1/mail/inbox/admin/INBOX').set(as(sue))).status).toBe(403);
    expect((await request(app).post('/api/v1/mail/inbox/admin/send').set(as(sue)).send({ to: ['a@example.com'], subject: 'x', text: 'y' })).status).toBe(403);
    const customer = await db.createTestUser();
    expect((await request(app).get('/api/v1/mail/inbox').set(as(customer))).status).toBe(403);
    expect(calls.filter((c) => c.argv[1] === 'admin')).toEqual([]);
  });

  it('unread badge adds INBOX unread across mailboxes', async () => {
    const sue = await staff('support', 'sue@dumuwaks.co.ke');
    const res = await request(app).get('/api/v1/mail/inbox/unread').set(as(sue));
    expect(res.body.data.unread).toBe(4);
  });
});

describe('reading', () => {
  it('opening marks it read, links the account of who wrote, and is not cached', async () => {
    const sue = await staff('support');
    const wanjiru = await db.createTestUser({ email: 'wanjiru@example.com' });
    const res = await request(app).get('/api/v1/mail/inbox/support/INBOX/7').set(as(sue));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.data.person._id).toBe(String(wanjiru._id));
    expect(calls.map((c) => c.argv.slice(0, 5))).toEqual([['read', 'support', 'INBOX', '7'], ['flag', 'support', 'INBOX', '7', 'seen']]);
  });

  it('refuses odd folders and numbers before reaching the server', async () => {
    const sue = await staff('support');
    expect((await request(app).get('/api/v1/mail/inbox/support/..%2F..%2Fetc/7').set(as(sue))).status).toBe(400);
    expect((await request(app).get('/api/v1/mail/inbox/support/INBOX/1%20OR%20ALL').set(as(sue))).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('attachments are always downloads, never shown in the page', async () => {
    const sue = await staff('support');
    const res = await request(app).get('/api/v1/mail/inbox/support/INBOX/7/attachments/0').set(as(sue));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="quote_script_.html"/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('answering', () => {
  it('sends as the mailbox with the staff name, body on stdin only, audited without addresses', async () => {
    const sue = await staff('support');
    await User.updateOne({ _id: sue._id }, { firstName: 'Sue' });
    const res = await request(app)
      .post('/api/v1/mail/inbox/support/send')
      .set(as(sue))
      .send({ to: ['wanjiru@example.com'], subject: 'Re: Booking help', text: 'Pole sana. We are on it.', inReplyTo: '<abc@example.com>', replyTo: { folder: 'INBOX', uid: 7 } });
    expect(res.status).toBe(201);
    const c = calls.find((x) => x.argv[0] === 'send');
    expect(c.argv).toEqual(['send', 'support', '--actor', String(sue._id)]);
    expect(JSON.parse(c.stdin)).toMatchObject({ fromName: 'Sue at DumuWaks', inReplyTo: '<abc@example.com>', replyTo: { folder: 'INBOX', uid: 7 } });
    const a = await AdminAudit.findOne({ action: 'inbox.send' }).lean();
    expect(a.detail).toEqual({ mailbox: 'support', recipients: 1, reply: true });
    expect(JSON.stringify(a)).not.toMatch(/wanjiru|Pole/);
  });

  it('refuses a header in the subject and display-name addresses', async () => {
    const sue = await staff('support');
    const send = (b) => request(app).post('/api/v1/mail/inbox/support/send').set(as(sue)).send({ to: ['a@example.com'], subject: 'Hi', text: 'x', ...b });
    expect((await send({ subject: 'Hi\r\nBcc: v@example.com' })).status).toBe(400);
    expect((await send({ to: ['Bob <a@example.com>'] })).status).toBe(400);
    expect((await send({ to: [] })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('moves (no delete), audited', async () => {
    const sue = await staff('support');
    expect((await request(app).post('/api/v1/mail/inbox/support/INBOX/7/move').set(as(sue)).send({ to: 'Trash' })).status).toBe(200);
    expect((await request(app).post('/api/v1/mail/inbox/support/INBOX/7/move').set(as(sue)).send({ to: 'Gone' })).status).toBe(400);
    expect(await AdminAudit.countDocuments({ action: 'inbox.move' })).toBe(1);
  });
});

describe('email to ticket', () => {
  it('makes one ticket per email, for the account if there is one', async () => {
    const sue = await staff('support');
    const wanjiru = await db.createTestUser({ email: 'wanjiru@example.com' });
    const first = await request(app).post('/api/v1/mail/inbox/support/INBOX/7/ticket').set(as(sue));
    expect(first.status).toBe(201);
    const again = await request(app).post('/api/v1/mail/inbox/support/INBOX/7/ticket').set(as(sue));
    expect(again.status).toBe(200);
    const t = await SupportTicket.find().lean();
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ source: 'email', subject: 'Booking help', contactEmail: 'wanjiru@example.com' });
    expect(String(t[0].customer)).toBe(String(wanjiru._id));
  });

  it('a stranger’s email still makes a ticket, with their address to answer', async () => {
    const sue = await staff('support');
    await request(app).post('/api/v1/mail/inbox/support/INBOX/7/ticket').set(as(sue));
    const t = await SupportTicket.findOne().lean();
    expect(t.customer).toBeUndefined();
    expect(t.contactEmail).toBe('wanjiru@example.com');
  });
});

describe('not installed', () => {
  it('says so plainly', async () => {
    inbox._setRunner(null);
    const sue = await staff('support');
    const res = await request(app).get('/api/v1/mail/inbox/support/INBOX').set(as(sue));
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('NOT_INSTALLED');
  });
});
