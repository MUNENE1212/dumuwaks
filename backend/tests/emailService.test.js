/**
 * Mail that can be trusted: the transport is strict, every failure maps to a
 * state, /health reports the state and nothing else, links use
 * CLIENT_WEB_URL, every template has a text part and escapes names.
 */

jest.mock('nodemailer');
const nodemailer = require('nodemailer');
const express = require('express');
const request = require('supertest');

const ENV_KEYS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'EMAIL_FROM', 'EMAIL_FROM_NAME', 'CLIENT_WEB_URL', 'CLIENT_WEB_URL_ALLOW', 'NODE_ENV', 'SUPPORT_EMAIL'];
const saved = {};

const configure = () => {
  process.env.SMTP_HOST = 'smtp.test.invalid';
  process.env.SMTP_PORT = '587';
  process.env.SMTP_USER = 'noreply@dumuwaks.co.ke';
  process.env.SMTP_PASS = 'not-a-real-password';
  process.env.EMAIL_FROM = 'noreply@dumuwaks.co.ke';
  process.env.CLIENT_WEB_URL = 'https://dumuwaks.co.ke';
};

let transport;
const mailError = (code, responseCode) => Object.assign(new Error(`boom ${code}`), { code, responseCode });

beforeEach(() => {
  ENV_KEYS.forEach((k) => { saved[k] = process.env[k]; });
  configure();
  transport = {
    verify: jest.fn().mockResolvedValue(true),
    sendMail: jest.fn().mockResolvedValue({ messageId: '<m@test>' }),
    close: jest.fn(),
  };
  nodemailer.createTransport.mockReturnValue(transport);
  jest.spyOn(console, 'error').mockImplementation(() => {});
  require('../src/services/email.service')._reset();
});

afterEach(() => {
  ENV_KEYS.forEach((k) => { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
});

const email = () => require('../src/services/email.service');

describe('transport', () => {
  it('requires STARTTLS on 587, sets timeouts and a pool', () => {
    const o = email().transportOptions();
    expect(o).toMatchObject({ port: 587, secure: false, requireTLS: true, pool: true });
    expect(o.connectionTimeout).toBe(10000);
    expect(o.greetingTimeout).toBe(10000);
    expect(o.socketTimeout).toBe(10000);
  });

  it('uses implicit TLS only on 465', () => {
    process.env.SMTP_PORT = '465';
    expect(email().transportOptions()).toMatchObject({ port: 465, secure: true, requireTLS: false });
  });

  it('sends with envelope.from = EMAIL_FROM and a text part', async () => {
    await email().sendVerificationEmail({ email: 'a@example.com', firstName: 'Wanjiru' }, 'tok123');
    const msg = transport.sendMail.mock.calls[0][0];
    expect(msg.envelope).toEqual({ from: 'noreply@dumuwaks.co.ke', to: 'a@example.com' });
    expect(msg.from).toEqual({ name: 'DumuWaks', address: 'noreply@dumuwaks.co.ke' });
    expect(msg.text).toContain('https://dumuwaks.co.ke/verify-email/tok123');
    expect(msg.html).toContain('https://dumuwaks.co.ke/verify-email/tok123');
  });
});

describe('mail state', () => {
  it.each([
    [mailError('EAUTH', 535), 'auth_failed'],
    [mailError('EAUTH'), 'auth_failed'],
    [mailError('ECONNECTION'), 'unreachable'],
    [mailError('ETIMEDOUT'), 'unreachable'],
    [mailError('ESOCKET'), 'unreachable'],
    [mailError('EENVELOPE', 550), 'error'],
  ])('verify failure %# maps to %s', async (err, state) => {
    transport.verify.mockRejectedValue(err);
    await expect(email().checkMail()).resolves.toBe(state);
    expect(email().getMailState()).toBe(state);
  });

  it('is ok when verify passes', async () => {
    await expect(email().checkMail()).resolves.toBe('ok');
  });

  it('is unconfigured when an SMTP variable is missing, without touching the network', async () => {
    delete process.env.SMTP_PASS;
    await expect(email().checkMail()).resolves.toBe('unconfigured');
    expect(nodemailer.createTransport).not.toHaveBeenCalled();
  });

  it('a failed send updates the state and the error carries no server text', async () => {
    transport.sendMail.mockRejectedValue(mailError('EAUTH', 535));
    await expect(email().sendEmail({ to: 'a@example.com', subject: 's', text: 't' }))
      .rejects.toMatchObject({ mailState: 'auth_failed', message: 'Failed to send email: auth_failed' });
    expect(email().getMailState()).toBe('auth_failed');
    const logged = console.error.mock.calls.flat().join(' ');
    expect(logged).not.toContain('a@example.com');
    expect(logged).not.toContain('boom');
  });

  it('the monitor timer does not hold the process open', () => {
    const t = email().startMailMonitor();
    expect(typeof t.hasRef === 'function' ? t.hasRef() : false).toBe(false);
    email().stopMailMonitor();
  });
});

describe('/health', () => {
  jest.doMock('../src/config/db', () => ({ checkDatabaseHealth: async () => ({ isHealthy: true }) }));
  const app = () => {
    const a = express();
    a.get('/health', require('../src/controllers/health.controller').createHealthHandler('abc123'));
    return a;
  };

  it('reports the mail state as one word and leaks no config', async () => {
    transport.verify.mockRejectedValue(mailError('EAUTH', 535));
    await email().checkMail();
    const res = await request(app()).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.mail).toBe('auth_failed');
    const body = JSON.stringify(res.body);
    for (const v of ['smtp.test.invalid', 'noreply@', 'not-a-real-password', 'smtp', 'dumuwaks.co.ke']) {
      expect(body).not.toContain(v);
    }
  });
});

describe('templates', () => {
  const t = () => require('../src/services/email/templates');
  const evil = { email: 'x@example.com', firstName: '<img src=x onerror=alert(1)>"Ann', role: 'customer' };
  const tech = { ...evil, role: 'technician' };
  const all = () => ({
    verification: t().verification(evil, 'tok'),
    passwordReset: t().passwordReset(evil, 'tok'),
    passwordChanged: t().passwordChanged(evil),
    welcomeCustomer: t().welcome(evil),
    welcomeTechnician: t().welcome(tech),
    notice: t().notice({ subject: 's', heading: 'h', intro: 'Hi <b>x</b>', rows: [['Job', '<script>x</script>']], why: 'You got this email because of a test.' }),
  });

  it.each(Object.keys(all()))('%s has a subject, an HTML part and a text part', (name) => {
    const m = all()[name];
    expect(m.subject).toBeTruthy();
    expect(m.html).toContain('<!DOCTYPE html>');
    expect(m.text.length).toBeGreaterThan(40);
    // the text part carries no template markup (a name typed with <> is just text there)
    expect(m.text).not.toMatch(/<(p|a|table|td|br|div|h1|ol|li|span)[\s>]/i);
  });

  it.each(Object.keys(all()))('%s escapes what a person typed', (name) => {
    const { html } = all()[name];
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('"Ann');
  });

  it.each(Object.keys(all()))('%s uses the brand layout: amber, support address, WhatsApp, a reason line, no red, no pixel', (name) => {
    const { html, text } = all()[name];
    expect(html).toContain('#e8a317');
    expect(html).not.toMatch(/#F44336/i);
    expect(html).toContain('support@dumuwaks.co.ke');
    expect(html).toContain('wa.me/254799954672');
    expect(html).toContain('You got this email because');
    expect(text).toContain('support@dumuwaks.co.ke');
    // the only image is the logo
    expect((html.match(/<img /g) || []).length).toBe(1);
    expect(html).toContain('https://dumuwaks.co.ke/images/logo-small.png');
  });

  it('links follow CLIENT_WEB_URL', () => {
    process.env.NODE_ENV = 'development';
    process.env.CLIENT_WEB_URL = 'http://localhost:5173/';
    expect(t().passwordReset(evil, 'abc').text).toContain('http://localhost:5173/reset-password/abc');
  });

  it('a production link never points at a host nobody allowed', () => {
    process.env.NODE_ENV = 'production';
    process.env.CLIENT_WEB_URL = 'https://dumuwaks.ementech.co.ke';
    expect(t().verification(evil, 'abc').text).toContain('https://dumuwaks.co.ke/verify-email/abc');
  });

  it('URL-encodes the token', () => {
    expect(t().link('/reset-password', 'a/b?c')).toBe('https://dumuwaks.co.ke/reset-password/a%2Fb%3Fc');
  });

  it('the technician welcome lists next steps; the customer one points at finding a fundi', () => {
    expect(t().welcome(tech).text).toMatch(/profile photo/i);
    expect(t().welcome(evil).text).toContain('/find-technicians');
  });
});
