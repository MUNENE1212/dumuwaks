const mongoose = require('mongoose');
const User = require('../models/User');
const EmailLog = require('../models/EmailLog');
const emailService = require('../services/email.service');
const { checkMailDns } = require('../services/mail/dnsCheck');
const { sendFreshVerification } = require('./auth.controller');

/**
 * Mail operations for staff.
 *   support + admin: the outbound log, and resending a verification or reset link.
 *   admin only:      the health panel and a test send to their own mailbox.
 *
 * Responses never contain tokens, links or message bodies.
 */

const PAGE_SIZE = 25;
const RESENDS_PER_TARGET_PER_HOUR = 3;
const HOUR_MS = 60 * 60 * 1000;
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The domain we send from (or are moving to). Not EMAIL_FROM: during the
// switch that still names the old relay's domain.
const sendingDomain = () => (process.env.MAIL_DOMAIN || 'dumuwaks.co.ke').toLowerCase();

/**
 * GET /api/v1/mail/log?q=&user=&status=&kind=&page=
 * q matches the start of the address (case-insensitive), so "amina@" or the full address works.
 */
exports.listLog = async (req, res) => {
  try {
    const filter = {};
    const { q, user, status, kind } = req.query;
    if (q) filter.to = { $regex: `^${escapeRegex(String(q).trim().toLowerCase())}` };
    // The route validates these; coerce anyway so no object ever reaches a query.
    if (user) filter.user = { $eq: String(user) };
    if (status) filter.status = { $eq: String(status) };
    if (kind) filter.kind = { $eq: String(kind) };
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);

    const [items, total] = await Promise.all([
      EmailLog.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .populate('user', 'firstName lastName role status isEmailVerified')
        .populate('by', 'firstName lastName role')
        .lean(),
      EmailLog.countDocuments(filter),
    ]);
    res.json({ success: true, message: 'Mail log', data: items, count: items.length, total, page, pages: Math.ceil(total / PAGE_SIZE) });
  } catch (error) {
    console.error(`[mail-ops] log: ${error.name}`);
    res.status(500).json({ success: false, message: 'Could not load the mail log' });
  }
};

/**
 * POST /api/v1/mail/resend { userId, kind: verification | password_reset }
 * The link goes to the account's own address; staff never see it.
 */
exports.resend = async (req, res) => {
  const userId = String(req.body.userId);
  const kind = String(req.body.kind);
  try {
    const user = await User.findOne({ _id: { $eq: userId } });
    if (!user) return res.status(404).json({ success: false, code: 'NO_USER', message: 'No such user' });

    // Customer care works with customers and technicians; staff accounts are the admin's.
    if (req.user.role !== 'admin' && ['admin', 'support'].includes(user.role)) {
      return res.status(403).json({ success: false, code: 'STAFF_ACCOUNT', message: 'Only an admin can send links to staff accounts' });
    }
    if (user.status !== 'active') {
      return res.status(409).json({ success: false, code: 'NOT_ACTIVE', message: `This account is ${user.status || 'not active'}; links are not sent to it` });
    }
    if (kind === 'verification' && user.isEmailVerified) {
      return res.status(409).json({ success: false, code: 'ALREADY_VERIFIED', message: 'This email address is already verified' });
    }

    const recent = await EmailLog.countDocuments({ user: user._id, kind: { $eq: kind }, by: { $exists: true }, createdAt: { $gte: new Date(Date.now() - HOUR_MS) } });
    if (recent >= RESENDS_PER_TARGET_PER_HOUR) {
      return res.status(429).json({ success: false, code: 'TOO_MANY', message: `Already sent ${recent} times in the last hour. Ask them to check spam, or try later.` });
    }

    if (kind === 'verification') {
      await sendFreshVerification(user, req.user._id);
    } else {
      const token = user.generatePasswordResetToken();
      await User.updateOne(
        { _id: user._id },
        { $set: { passwordResetToken: user.passwordResetToken, passwordResetExpires: user.passwordResetExpires } }
      );
      await emailService.sendPasswordResetEmail(user, token, req.user._id);
    }
    res.json({ success: true, code: 'SENT', message: kind === 'verification' ? 'Verification link sent' : 'Password reset link sent (valid for 1 hour)' });
  } catch (error) {
    if (error.mailState) {
      return res.status(502).json({ success: false, code: 'MAIL_FAILED', mailState: error.mailState, message: `The mail server did not take it (${error.mailState}). It is in the log.` });
    }
    console.error(`[mail-ops] resend: ${error.name}`);
    res.status(500).json({ success: false, message: 'Could not send the link' });
  }
};

/** GET /api/v1/mail/health (admin) */
exports.health = async (req, res) => {
  try {
    const since = new Date(Date.now() - 24 * HOUR_MS);
    const [counts, failures, dnsResult] = await Promise.all([
      EmailLog.aggregate([{ $match: { createdAt: { $gte: since } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      EmailLog.aggregate([
        { $match: { createdAt: { $gte: since }, status: 'failed' } },
        { $group: { _id: '$failure', n: { $sum: 1 } } },
      ]),
      checkMailDns({
        domain: sendingDomain(),
        selector: process.env.MAIL_DKIM_SELECTOR || 'mail',
        serverIp: process.env.MAIL_SERVER_IP || '69.164.244.165',
      }).catch((e) => ({ error: e.code || 'EDNS' })),
    ]);
    const byStatus = Object.fromEntries(counts.map((c) => [c._id, c.n]));
    res.json({
      success: true,
      message: 'Mail health',
      data: {
        ...emailService.getMailStatus(),
        last24h: { sent: byStatus.sent || 0, failed: byStatus.failed || 0, failures: Object.fromEntries(failures.map((f) => [f._id || 'error', f.n])) },
        dns: dnsResult,
        database: mongoose.connection.readyState === 1 ? 'connected' : 'down',
      },
    });
  } catch (error) {
    console.error(`[mail-ops] health: ${error.name}`);
    res.status(500).json({ success: false, message: 'Could not read mail health' });
  }
};

/** POST /api/v1/mail/check (admin): re-run the SMTP login check now. */
exports.recheck = async (req, res) => {
  const state = await emailService.checkMail();
  res.json({ success: true, message: 'Checked', data: emailService.getMailStatus(), state });
};

/** POST /api/v1/mail/test (admin): a test message to the admin's own address. */
exports.sendTest = async (req, res) => {
  try {
    const when = new Date().toISOString().replace('T', ' ').slice(0, 19);
    await emailService.sendEmail({
      to: req.user.email,
      subject: `DumuWaks mail test ${when} UTC`,
      text: `This is a test from the DumuWaks admin mail panel, sent ${when} UTC.\n\nIf it reached your inbox (not spam), sending works. Check the headers for dkim=pass, spf=pass and dmarc=pass.`,
      meta: { kind: 'test', user: req.user._id, by: req.user._id },
    });
    res.json({ success: true, code: 'SENT', message: `Test sent to ${req.user.email}` });
  } catch (error) {
    res.status(502).json({ success: false, code: 'MAIL_FAILED', mailState: error.mailState || 'error', message: `The mail server did not take it (${error.mailState || 'error'})` });
  }
};
