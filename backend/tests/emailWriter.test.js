/**
 * Writing help for staff email. Z.ai is a fake transport recording what would
 * leave the server; nothing here calls the internet.
 */
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const db = require('./utils/dbHandler');
const AdminAudit = require('../src/models/AdminAudit');
const zai = require('../src/services/ai/zai');
const { _internals } = require('../src/services/ai/emailWriter');

let app;
let sent;
let answer;
const as = (u) => ({ Authorization: `Bearer ${jwt.sign({ id: u._id }, process.env.JWT_SECRET, { expiresIn: '1h' })}` });
const staff = (role) =>
  db.createTestUser({ role, firstName: 'Faith', email: `${role}${Date.now()}@example.com`, ...(role === 'admin' ? { twoFactorEnabled: true } : {}) });
const reply = (o) => ({ data: { choices: [{ message: { content: typeof o === 'string' ? o : JSON.stringify(o) } }] } });

beforeAll(async () => {
  await db.connect();
  app = express();
  app.use(express.json());
  app.use('/api/v1/mail/write', require('../src/routes/writer.routes'));
});
afterAll(async () => {
  zai._setTransport((url, body, headers, timeout) => require('axios').post(url, body, { headers, timeout }));
  delete process.env.ZAI_API_KEY;
  await db.closeDatabase();
});
beforeEach(async () => {
  await AdminAudit.collection.deleteMany({});
  process.env.ZAI_API_KEY = 'test-key-not-real';
  sent = [];
  answer = reply({ subject: 'Your profile', body: 'Hi Amina,\n\nThanks.\n\nKind regards,\nFaith\nDumuWaks' });
  zai._setTransport(async (url, body) => {
    sent.push({ url, body });
    if (typeof answer === 'function') return answer(url, body);
    return answer;
  });
});

describe('who may use it', () => {
  it('support and admin only', async () => {
    const customer = await db.createTestUser();
    const provider = await db.createTestUser({ role: 'technician' });
    for (const u of [customer, provider]) {
      expect((await request(app).post('/api/v1/mail/write').set(as(u)).send({ action: 'improve', text: 'hi' })).status).toBe(403);
    }
    expect((await request(app).post('/api/v1/mail/write').send({ action: 'improve', text: 'hi' })).status).toBe(401);
    const sue = await staff('support');
    expect((await request(app).post('/api/v1/mail/write').set(as(sue)).send({ action: 'improve', text: 'hi there' })).status).toBe(200);
  });

  it('says plainly when the key is missing, and status shows it off', async () => {
    delete process.env.ZAI_API_KEY;
    const admin = await staff('admin');
    expect((await request(app).get('/api/v1/mail/write/status').set(as(admin))).body.data.enabled).toBe(false);
    const res = await request(app).post('/api/v1/mail/write').set(as(admin)).send({ action: 'improve', text: 'hi there' });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('AI_OFF');
    expect(sent).toHaveLength(0);
  });

  it('refuses an unknown action and over-long text', async () => {
    const sue = await staff('support');
    expect((await request(app).post('/api/v1/mail/write').set(as(sue)).send({ action: 'send', text: 'x' })).status).toBe(400);
    expect((await request(app).post('/api/v1/mail/write').set(as(sue)).send({ action: 'improve', text: 'x'.repeat(20001) })).status).toBe(400);
  });
});

describe('what leaves the server', () => {
  it('no email address or phone number reaches Z.ai, and they come back in the answer', async () => {
    const sue = await staff('support');
    answer = (url, body) => {
      const user = body.messages[1].content;
      expect(user).not.toMatch(/amina@example\.com|0712 345 678|\+254712345678/);
      expect(user).toContain('[email1]');
      expect(user).toContain('[phone1]');
      return reply({ subject: 'Your booking', body: 'Dear Amina,\n\nWe will email [email1] and call [phone1].\n\nKind regards,\nFaith\nDumuWaks' });
    };
    const res = await request(app)
      .post('/api/v1/mail/write')
      .set(as(sue))
      .send({ action: 'improve', text: 'tell amina we email amina@example.com and call 0712 345 678 tomorrow' });
    expect(res.status).toBe(200);
    expect(res.body.data.body).toContain('amina@example.com');
    expect(res.body.data.body).toContain('0712 345 678');
  });

  it('the quoted email under a reply stays here, and is put back under the answer', async () => {
    const sue = await staff('support');
    const quoted = '\n\n\nOn Mon, 21 Dec, Wanjiru wrote:\n> my fundi never came\n> please refund';
    answer = (url, body) => {
      expect(body.messages[1].content).not.toContain('my fundi never came');
      return reply({ subject: 'Re: Booking', body: 'Dear Wanjiru,\n\nSorry.' });
    };
    const res = await request(app).post('/api/v1/mail/write').set(as(sue)).send({ action: 'improve', subject: 'Re: Booking', text: `sorry about that we fix${quoted}` });
    expect(res.body.data.body.endsWith(quoted)).toBe(true);
  });

  it('a draft that answers an email may read it, without its addresses', async () => {
    const sue = await staff('support');
    answer = (url, body) => {
      const user = body.messages[1].content;
      expect(user).toContain('my fundi never came');
      expect(user).not.toContain('wanjiru@example.com');
      return reply({ subject: 'Re: Booking', body: 'Dear Wanjiru,\n\nWe are sorry.' });
    };
    const res = await request(app)
      .post('/api/v1/mail/write')
      .set(as(sue))
      .send({ action: 'draft', purpose: 'apologise and offer another provider', text: '\n\n\nOn Mon, Wanjiru wrote:\n> my fundi never came, write to wanjiru@example.com' });
    expect(res.status).toBe(200);
  });

  it('asks the coding surface first, then the free model, with thinking off', async () => {
    const sue = await staff('support');
    answer = (url) => {
      if (url.includes('/coding/')) throw Object.assign(new Error('x'), { response: { status: 429, data: { error: { code: '1113' } } } });
      return reply({ subject: 's', body: 'b' });
    };
    const res = await request(app).post('/api/v1/mail/write').set(as(sue)).send({ action: 'grammar', text: 'helo' });
    expect(res.status).toBe(200);
    expect(sent.map((s) => s.url)).toEqual(['https://api.z.ai/api/coding/paas/v4/chat/completions', 'https://api.z.ai/api/paas/v4/chat/completions']);
    expect(sent.map((s) => s.body.model)).toEqual(['glm-4.7', 'glm-4.5-flash']);
    expect(sent[0].body.thinking).toEqual({ type: 'disabled' });
  });

  it('the system prompt carries the voice and today\'s payment wording, never escrow', async () => {
    const sue = await staff('support');
    await request(app).post('/api/v1/mail/write').set(as(sue)).send({ action: 'draft', purpose: 'explain how paying works', tone: 'warm' });
    const system = sent[0].body.messages[0].content;
    expect(system).toMatch(/Kind regards/);
    expect(system).toMatch(/Never promise escrow/);
    expect(system).toMatch(/deposit/i);
    expect(system).toMatch(/Warm/);
  });

  it('records who asked and how much, never the words', async () => {
    const admin = await staff('admin');
    await request(app).post('/api/v1/mail/write').set(as(admin)).send({ action: 'shorten', text: 'a secret complaint about a booking' });
    await new Promise((r) => setTimeout(r, 50));
    const a = await AdminAudit.findOne({ action: 'mail.write' }).lean();
    expect(a.detail).toMatchObject({ action: 'shorten', chars: 34 });
    expect(JSON.stringify(a)).not.toContain('secret complaint');
  });

  it('a broken key or a dead service is a clear error, not a crash', async () => {
    const sue = await staff('support');
    answer = () => {
      throw Object.assign(new Error('x'), { response: { status: 401, data: {} } });
    };
    const res = await request(app).post('/api/v1/mail/write').set(as(sue)).send({ action: 'improve', text: 'hello there' });
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('AI_KEY');
  });
});

describe('checks on the answer', () => {
  it('flags amounts, links and promises it added, a lost placeholder, and gaps to fill', async () => {
    const sue = await staff('support');
    answer = reply({
      subject: 'Welcome',
      body: 'Hi,\n\nYou are now verified and will earn KSh 5,000 a week. See https://example.com/x by [date].\n\nKind regards,\nFaith\nDumuWaks',
    });
    const res = await request(app).post('/api/v1/mail/write').set(as(sue)).send({ action: 'improve', text: 'Hi {first name}, welcome to DumuWaks' });
    const c = res.body.data.checks.join(' | ');
    expect(c).toMatch(/KSh 5,000/);
    expect(c).toContain('https://example.com/x');
    expect(c).toMatch(/"verified"/);
    expect(c).toMatch(/\{first name\} was lost/);
    expect(c).toMatch(/Fill in \[date\]/);
  });

  it('says nothing about facts the staff member gave', async () => {
    const sue = await staff('support');
    answer = reply({ subject: 'Refund', body: 'Dear Amina,\n\nWe will refund KSh 1,500 today.' });
    const res = await request(app).post('/api/v1/mail/write').set(as(sue)).send({ action: 'improve', text: 'we refund KSh 1,500 today' });
    expect(res.body.data.checks).toEqual([]);
  });

  it('reads an answer wrapped in a code fence, or plain text', () => {
    expect(_internals.parse('```json\n{"subject":"a","body":"b"}\n```')).toEqual({ subject: 'a', body: 'b' });
    expect(_internals.parse('Just text')).toEqual({ subject: '', body: 'Just text' });
  });

  it('finds addresses inside brackets and at the end of a sentence, and stays fast on hostile input', () => {
    const { out, restore } = _internals.redact(['Write to <amina@example.com>, or a.b@mail.example.co.ke. Not this: a@b, @x.com']);
    expect(out[0]).toBe('Write to <[email1]>, or [email2]. Not this: a@b, @x.com');
    expect(restore(out[0])).toContain('<amina@example.com>');
    const t0 = Date.now();
    _internals.redact(['%'.repeat(50000) + ' ' + '1 '.repeat(25000) + '-'.repeat(50000)]);
    expect(Date.now() - t0).toBeLessThan(1000);
  });

  it('leaves amounts, years and ID numbers alone when hiding phone numbers', () => {
    const { out } = _internals.redact(['Pay 1,500 by 2026-12-30, ID 12345678, call +254 712 345 678']);
    expect(out[0]).toBe('Pay 1,500 by 2026-12-30, ID 12345678, call [phone1]');
  });
});
