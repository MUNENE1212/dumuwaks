const nodemailer = require('nodemailer');
const templates = require('./email/templates');

/**
 * Email Service
 *
 * DumuWaks sends from its own domain through the Emen mail server
 * (mail.ementech.co.ke, Postfix + OpenDKIM), authenticated as noreply@.
 *
 * Why the transport is strict:
 *   - requireTLS on 587: a server or middlebox that drops STARTTLS must not
 *     get the SMTP password in plain text.
 *   - envelope.from = EMAIL_FROM, so the address SPF checks is the one the
 *     From header shows (DMARC alignment).
 *   - short timeouts, so a dead relay fails a request in seconds, not minutes.
 *
 * Why there is a state: from October to December 2026 the old relay refused
 * our login (535) and nothing noticed. The transport is verified at boot and
 * every 30 minutes, and /health reports the result as one word.
 */

const MAIL_STATES = ['ok', 'auth_failed', 'unreachable', 'unconfigured', 'unknown', 'error'];
const CHECK_INTERVAL_MS = 30 * 60 * 1000;
const TIMEOUT_MS = 10 * 1000;

let transporter = null;
let mailState = 'unknown';
let monitor = null;

function isConfigured(env = process.env) {
  return Boolean(env.SMTP_HOST && env.SMTP_PORT && env.SMTP_USER && env.SMTP_PASS && env.EMAIL_FROM);
}

/** Map a nodemailer error to a state. No message text leaves this function. */
function classifyMailError(error) {
  const code = error && error.code;
  const responseCode = error && error.responseCode;
  if (code === 'EAUTH' || responseCode === 535 || responseCode === 534) return 'auth_failed';
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EHOSTUNREACH'].includes(code)) {
    return 'unreachable';
  }
  if (code === 'EUNCONFIGURED') return 'unconfigured';
  return 'error';
}

function transportOptions(env = process.env) {
  const port = parseInt(env.SMTP_PORT, 10);
  const secure = port === 465; // implicit TLS only on 465
  return {
    host: env.SMTP_HOST,
    port,
    secure,
    requireTLS: !secure, // STARTTLS or nothing; never AUTH in the clear
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    pool: true,
    maxConnections: 2,
    maxMessages: 50,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS,
    tls: { minVersion: 'TLSv1.2' },
  };
}

function getTransporter() {
  if (!isConfigured()) {
    const err = new Error('SMTP is not configured');
    err.code = 'EUNCONFIGURED';
    throw err;
  }
  if (!transporter) transporter = nodemailer.createTransport(transportOptions());
  return transporter;
}

/** Verify the transport now and cache the state. Never throws. */
async function checkMail() {
  if (!isConfigured()) {
    mailState = 'unconfigured';
    return mailState;
  }
  try {
    await getTransporter().verify();
    mailState = 'ok';
  } catch (error) {
    mailState = classifyMailError(error);
    console.error(`[mail] verify failed: ${mailState} (${error.code || 'EUNKNOWN'}${error.responseCode ? ` ${error.responseCode}` : ''})`);
  }
  return mailState;
}

function getMailState() {
  return mailState;
}

/** Boot check plus a check every 30 minutes. The timer never holds the process open. */
function startMailMonitor() {
  if (monitor) return monitor;
  checkMail();
  monitor = setInterval(checkMail, CHECK_INTERVAL_MS);
  if (monitor.unref) monitor.unref();
  return monitor;
}

function stopMailMonitor() {
  if (monitor) clearInterval(monitor);
  monitor = null;
}

/** For tests: forget the transport and the state. */
function _reset() {
  stopMailMonitor();
  if (transporter && transporter.close) transporter.close();
  transporter = null;
  mailState = 'unknown';
}

/**
 * Send one message. Every message has a plain-text part: callers pass
 * `text`, or `html` and `text` together (templates always produce both).
 */
async function sendEmail(options) {
  try {
    const from = process.env.EMAIL_FROM;
    const info = await getTransporter().sendMail({
      from: { name: process.env.EMAIL_FROM_NAME || 'DumuWaks', address: from },
      envelope: { from, to: options.to },
      replyTo: options.replyTo,
      to: options.to,
      subject: options.subject,
      html: options.html,
      text: options.text,
    });
    if (mailState !== 'ok') mailState = 'ok';
    return { success: true, messageId: info.messageId };
  } catch (error) {
    // One line, no recipient, no server text: the class of failure is what an operator needs.
    const code = error.code || 'EUNKNOWN';
    const state = classifyMailError(error);
    if (state === 'auth_failed' || state === 'unreachable' || state === 'unconfigured') mailState = state;
    console.error(`Email sending error: ${code}${error.responseCode ? ` ${error.responseCode}` : ''} (${state})`);
    const wrapped = new Error(`Failed to send email: ${state}`);
    wrapped.code = code;
    wrapped.mailState = state;
    throw wrapped;
  }
}

const sendTemplate = (to, message) => sendEmail({ to, ...message });

exports.sendEmail = sendEmail;
exports.sendVerificationEmail = (user, token) => sendTemplate(user.email, templates.verification(user, token));
exports.sendPasswordResetEmail = (user, token) => sendTemplate(user.email, templates.passwordReset(user, token));
exports.sendPasswordChangedEmail = (user) => sendTemplate(user.email, templates.passwordChanged(user));
exports.sendWelcomeEmail = (user) => sendTemplate(user.email, templates.welcome(user));

exports.sendBookingConfirmationEmail = (booking, customer, technician) =>
  sendTemplate(
    customer.email,
    templates.notice({
      subject: `Booking confirmed: ${templates.plain(booking.bookingNumber)}`,
      heading: 'Your booking is confirmed',
      intro: `Hi ${templates.plain(customer.firstName) || 'there'}, your booking is confirmed. The fundi will contact you to agree the details.`,
      rows: [
        ['Booking', booking.bookingNumber],
        ['Service', booking.serviceCategory],
        ['Fundi', `${technician.firstName || ''} ${technician.lastName || ''}`.trim()],
        ['Date', booking.schedule?.date ? new Date(booking.schedule.date).toLocaleDateString('en-KE') : ''],
        ['Time', booking.schedule?.time],
        ['Where', booking.location?.address],
      ],
      cta: { href: templates.link(`/bookings/${booking._id}`), label: 'View booking' },
      why: 'You got this email because you booked a job on DumuWaks.',
    })
  );

exports.sendNewBookingToTechnician = (booking, technician, customer) =>
  sendTemplate(
    technician.email,
    templates.notice({
      subject: `New job request: ${templates.plain(booking.bookingNumber)}`,
      heading: 'You have a new job request',
      intro: `Hi ${templates.plain(technician.firstName) || 'there'}, a customer has asked for you.`,
      rows: [
        ['Booking', booking.bookingNumber],
        ['Service', booking.serviceCategory],
        ['Customer', `${customer.firstName || ''} ${customer.lastName || ''}`.trim()],
        ['Date', booking.schedule?.date ? new Date(booking.schedule.date).toLocaleDateString('en-KE') : ''],
        ['Time', booking.schedule?.time],
        ['Where', booking.location?.address],
        ['Job', booking.description],
      ],
      cta: { href: templates.link(`/bookings/${booking._id}`), label: 'View job' },
      why: 'You got this email because you are a DumuWaks technician and a customer asked for you.',
    })
  );

exports.sendPaymentReceipt = (transaction, user) =>
  sendTemplate(
    user.email,
    templates.notice({
      subject: `Payment receipt: ${templates.plain(transaction.transactionNumber)}`,
      heading: 'Payment received',
      intro: `Hi ${templates.plain(user.firstName) || 'there'}, we have received your payment.`,
      rows: [
        ['Transaction', transaction.transactionNumber],
        ['Amount', `KES ${Number(transaction.amount?.gross || 0).toLocaleString('en-KE')}`],
        ['Method', String(transaction.gateway || '').toUpperCase()],
        ['Status', transaction.status],
        ['Date', transaction.createdAt ? new Date(transaction.createdAt).toLocaleString('en-KE') : ''],
      ],
      why: 'You got this email because you paid for a job on DumuWaks.',
    })
  );

exports.MAIL_STATES = MAIL_STATES;
exports.classifyMailError = classifyMailError;
exports.transportOptions = transportOptions;
exports.checkMail = checkMail;
exports.getMailState = getMailState;
exports.startMailMonitor = startMailMonitor;
exports.stopMailMonitor = stopMailMonitor;
exports._reset = _reset;
