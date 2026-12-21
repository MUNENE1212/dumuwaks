const crypto = require('crypto');
const User = require('../models/User');
const MailAdminAudit = require('../models/MailAdminAudit');
const mailctl = require('../services/mail/mailctl');
const { totpOk } = require('./auth.controller');

/**
 * Mailbox and alias admin for @dumuwaks.co.ke (admin only).
 *
 * Every change needs the admin's current authenticator code, even inside a
 * session, and is written to MailAdminAudit whatever the outcome.
 * Passwords are generated here, sent to the helper on stdin, returned once
 * in the response and stored nowhere.
 */

// Where a person points their mail app. Measured on the box 2026-12-09:
// Dovecot and Postfix present mail.ementech.co.ke (the only name on the
// certificate); 993 and 587 are the ports listening.
const clientSettings = () => {
  const host = process.env.MAIL_CLIENT_HOST || 'mail.ementech.co.ke';
  return {
    incoming: { protocol: 'IMAP', host, port: 993, security: 'SSL/TLS' },
    outgoing: { protocol: 'SMTP', host, port: 587, security: 'STARTTLS' },
    username: 'The full email address',
  };
};

// 24 characters from 18 random bytes; base64url never contains ':' or a line break.
const newSecret = () => crypto.randomBytes(18).toString('base64url');

const fail = (res, e) => {
  if (e instanceof mailctl.MailctlError) {
    return res.status(e.status).json({ success: false, code: e.code, message: e.message });
  }
  console.error(`[mailboxes] ${e.name}`);
  return res.status(500).json({ success: false, message: 'Mailbox action failed' });
};

/** GET /api/v1/mail/mailboxes */
exports.list = async (req, res) => {
  try {
    const [state, queue] = await Promise.allSettled([mailctl.run('list'), mailctl.run('queue')]);
    if (state.status === 'rejected') return fail(res, state.reason);
    const { ok, ...data } = state.value;
    return res.json({
      success: true,
      message: 'Mailboxes',
      data: {
        ...data,
        queue: queue.status === 'fulfilled' ? { queued: queue.value.queued, deferred: queue.value.deferred } : null,
        clientSettings: clientSettings(),
      },
    });
  } catch (e) {
    return fail(res, e);
  }
};

/** GET /api/v1/mail/mailboxes/audit */
exports.audit = async (req, res) => {
  try {
    const rows = await MailAdminAudit.find()
      .sort({ createdAt: -1 })
      .limit(50)
      .populate('actor', 'firstName lastName role')
      .lean();
    return res.json({ success: true, message: 'Mailbox changes', data: rows, count: rows.length });
  } catch (e) {
    return fail(res, e);
  }
};

const DONE_TEXT = {
  disable: (a) => `${a} can no longer log in or send. Its mail is still delivered and kept.`,
  enable: (a) => `${a} can log in and send again`,
  'add-mailbox': (a) => `Created ${a}`,
  'add-alias': (a, targets) => `${a} now forwards to ${targets.join(', ')}`,
  'remove-alias': (a) => `Removed ${a}`,
};
const doneText = (verb, { address, targets = [] }) =>
  DONE_TEXT[verb]?.(address, targets) ?? `The login for ${address} was changed`;

/**
 * One handler for every change. Body: { totp, local?, targets? }.
 * verb is fixed by the route, never taken from the request.
 */
const change = (verb) => async (req, res) => {
  const local = String(req.body.local || '').toLowerCase();
  const targets = Array.isArray(req.body.targets) ? req.body.targets.map((t) => String(t).toLowerCase()) : [];
  const entry = { actor: req.user._id, verb, target: local, targets, ip: req.ip };
  const record = (result, code) => MailAdminAudit.create({ ...entry, result, code }).catch(() => null);

  try {
    const me = await User.findById(req.user._id).select('+twoFactorSecret');
    if (!me || !totpOk(me, req.body.totp)) {
      await record('refused', 'BAD_TOTP');
      // 403, not 401: a 401 would sign the admin out.
      return res.status(403).json({ success: false, code: 'BAD_TOTP', message: 'That authenticator code is wrong or expired. Use the current one.' });
    }

    const secret = verb === 'add-mailbox' || verb === 'set-password' ? newSecret() : null;
    const args = verb === 'add-alias' ? [local, targets.join(',')] : [local];
    const result = await mailctl.run(verb, args, { actor: req.user._id, secret });
    await record('ok');

    res.set('Cache-Control', 'no-store');
    const { ok, done, ...rest } = result;
    return res.json({
      success: true,
      message: doneText(verb, result),
      data: {
        ...rest,
        ...(secret ? { secret, shownOnce: true, clientSettings: clientSettings() } : {}),
      },
    });
  } catch (e) {
    await record(e instanceof mailctl.MailctlError && e.status < 500 ? 'refused' : 'failed', e.code);
    return fail(res, e);
  }
};

exports.addMailbox = change('add-mailbox');
exports.setPassword = change('set-password');
exports.disable = change('disable');
exports.enable = change('enable');
exports.addAlias = change('add-alias');
exports.removeAlias = change('remove-alias');
