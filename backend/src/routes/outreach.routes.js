const express = require('express');
const rateLimit = require('express-rate-limit');
const { body, param } = require('express-validator');
const { protect, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validation');
const Outreach = require('../models/Outreach');
const User = require('../models/User');
const AdminAudit = require('../models/AdminAudit');
const outreach = require('../services/email/outreach');
const sender = require('../services/email/campaignSender');
const runner = require('../services/outreachRunner');
const templates = require('../services/email/templates');
const { sendDirect, DirectEmailRefused } = require('../services/email/direct');
const { totpOk } = require('../controllers/auth.controller');
const phone = require('../services/outreach/phone');
const line = require('../services/outreach/lineCampaigns');
const smsProvider = require('../services/sms/provider');

/**
 * Messages from the admin dashboard.
 *
 *   /api/v1/admin/outreach            write, preview, test and send to a group,
 *                                     by email, WhatsApp or SMS (`channel`)
 *   /api/v1/admin/outreach/direct/:id one email to one person
 *
 * WhatsApp goes out on the 0799 line through its own campaign engine and
 * rules (director, 2026-12-27; services/outreach/lineCampaigns.js). SMS waits
 * for a provider (services/sms/provider.js). Both carry service messages only
 * (services/outreach/phone.js).
 */

const router = express.Router();
router.use(protect);
router.use(authorize('admin'));

const adminKey = (req) => `outreach-${req.user._id}`;
const limiter = (max, windowMs, message) =>
  rateLimit({ windowMs, max, keyGenerator: adminKey, standardHeaders: true, legacyHeaders: false, message: { success: false, code: 'TOO_MANY', message } });
const proofLimiter = limiter(10, 60 * 60 * 1000, 'Ten test emails an hour is the limit.');
const directLimiter = limiter(30, 60 * 60 * 1000, 'Thirty emails to single people an hour is the limit.');

const audit = (req, action, extra = {}) =>
  AdminAudit.create({ actor: req.user._id, action, ip: req.ip, ...extra }).catch((e) => console.error(`[outreach] audit: ${e.message}`));

const EDITABLE = ['draft', 'paused'];
const byEmail = (v, { req }) => (req.body.channel || 'email') === 'email';
const isPhone = (doc) => doc.channel === 'whatsapp' || doc.channel === 'sms';
const problemOf = (doc) => (isPhone(doc) ? phone.problem(doc) : outreach.problem(doc));
/** Why this channel cannot send at all right now (not about the message), or null. */
const channelDown = (doc) =>
  doc.channel === 'whatsapp' ? (line.configured() ? null : 'WhatsApp campaigns are not connected to the 0799 line yet') : doc.channel === 'sms' ? smsProvider.notReady() : null;
const fields = (optional) => {
  const o = (c) => (optional ? c.optional() : c);
  return [
    o(body('title').isString().trim().isLength({ min: 1, max: 80 })),
    o(body('kind').isIn(['service', 'marketing'])),
    body('channel').optional().isIn(Outreach.CHANNELS),
    o(body('audience.roles').isArray({ min: 1 })),
    body('audience.roles.*').optional().isIn(Outreach.ROLES),
    body('audience.emailVerifiedOnly').optional().isBoolean(),
    body('audience.idCheckedOnly').optional().isBoolean(),
    body('audience.joinedAfter').optional({ values: 'falsy' }).isISO8601(),
    body('audience.joinedBefore').optional({ values: 'falsy' }).isISO8601(),
    body('audience.categories').optional().isArray({ max: 30 }),
    body('audience.categories.*').optional().isString().trim().isLength({ min: 1, max: 60 }),
    body('audience.places').optional().isArray({ max: 10 }),
    body('audience.places.*').optional().isString().trim().isLength({ min: 1, max: 60 }),
    body('audience.missing').optional().isArray({ max: 5 }),
    body('audience.missing.*').optional().isIn(['email', 'work', 'area', 'id', 'payout']),
    // Email needs a subject and a heading; WhatsApp and SMS have neither
    o(body('subject').if(byEmail).isString().trim().isLength({ min: 1, max: 120 })),
    o(body('heading').if(byEmail).isString().trim().isLength({ min: 1, max: 120 })),
    body('subject').optional({ values: 'falsy' }).isString().isLength({ max: 120 }),
    body('heading').optional({ values: 'falsy' }).isString().isLength({ max: 120 }),
    o(body('body').isString().isLength({ min: 1, max: 5000 })),
    body('button.label').optional({ values: 'falsy' }).isString().trim().isLength({ max: 40 }),
    body('button.href').optional({ values: 'falsy' }).custom((v) => Boolean(outreach.ownLink(v))).withMessage('The button may only link to https://dumuwaks.co.ke'),
  ];
};
const pick = (b) => {
  const out = {};
  for (const k of ['title', 'kind', 'channel', 'subject', 'heading', 'body']) if (b[k] !== undefined) out[k] = b[k];
  if (b.audience) {
    out.audience = {
      roles: b.audience.roles,
      emailVerifiedOnly: Boolean(b.audience.emailVerifiedOnly),
      idCheckedOnly: Boolean(b.audience.idCheckedOnly),
      joinedAfter: b.audience.joinedAfter || undefined,
      joinedBefore: b.audience.joinedBefore || undefined,
      categories: b.audience.categories?.length ? b.audience.categories : undefined,
      places: b.audience.places?.length ? b.audience.places : undefined,
      missing: b.audience.missing?.length ? b.audience.missing : undefined,
    };
  }
  if (b.button !== undefined) out.button = { label: b.button?.label || undefined, href: b.button?.href || undefined };
  return out;
};
const byId = [param('id').isMongoId(), validate];
const fail = (res, e) => {
  console.error(`[outreach] ${e.message}`);
  res.status(500).json({ success: false, message: 'Something went wrong. Nothing was sent.' });
};

async function view(doc) {
  const plain = doc.toObject ? doc.toObject() : doc;
  return {
    ...plain,
    channel: plain.channel || 'email',
    progress: doc.channel === 'whatsapp' ? { sent: plain.line?.counts?.sent || 0, skipped: plain.line?.counts?.skipped || 0, failed: plain.line?.counts?.failed || 0 } : await runner.progress(doc),
    problem: problemOf(doc),
    channelDown: channelDown(doc),
  };
}

// ---------- the group emails ----------

router.get('/', async (req, res) => {
  try {
    const docs = await Outreach.find({}).sort({ createdAt: -1 }).limit(100);
    res.json({
      success: true,
      data: await Promise.all(docs.map(view)),
      rules: { dailyCap: sender.DAILY_CAP, secondsApart: sender.INTERVAL_MS / 1000, hours: `${sender.OPEN_HOUR}:00-${sender.CLOSE_HOUR}:00`, perTick: runner.PER_TICK },
    });
  } catch (e) {
    fail(res, e);
  }
});

router.post('/', [...fields(false), validate], async (req, res) => {
  try {
    const doc = await Outreach.create({ ...pick(req.body), createdBy: req.user._id });
    audit(req, 'outreach.create', { detail: { id: String(doc._id), kind: doc.kind } });
    res.status(201).json({ success: true, data: await view(doc) });
  } catch (e) {
    if (e.name === 'ValidationError') return res.status(400).json({ success: false, message: e.message });
    fail(res, e);
  }
});

router.patch('/:id', [...byId.slice(0, 1), ...fields(true), validate], async (req, res) => {
  try {
    const doc = await Outreach.findById(req.params.id);
    if (!doc) return res.status(404).json({ success: false, message: 'Not found' });
    if (!EDITABLE.includes(doc.status)) return res.status(409).json({ success: false, message: `It is ${doc.status}; only a draft or a paused email can be changed.` });
    doc.set(pick(req.body));
    await doc.save();
    audit(req, 'outreach.edit', { detail: { id: String(doc._id) } });
    res.json({ success: true, data: await view(doc) });
  } catch (e) {
    if (e.name === 'ValidationError') return res.status(400).json({ success: false, message: e.message });
    fail(res, e);
  }
});

router.delete('/:id', byId, async (req, res) => {
  try {
    const gone = await Outreach.findOneAndDelete({ _id: req.params.id, status: 'draft' });
    if (!gone) return res.status(409).json({ success: false, message: 'Only a draft that was never started can be deleted.' });
    audit(req, 'outreach.delete', { detail: { id: req.params.id } });
    res.json({ success: true });
  } catch (e) {
    fail(res, e);
  }
});

/** Counts of who would get it and why others would not, and the email as one person would see it. */
router.get('/:id/plan', byId, async (req, res) => {
  try {
    const doc = await Outreach.findById(req.params.id);
    if (!doc) return res.status(404).json({ success: false, message: 'Not found' });
    if (isPhone(doc)) return res.json({ success: true, data: await phonePlan(doc) });
    const campaign = outreach.build(doc);
    const problem = outreach.problem(doc);
    const { report } = await sender.plan(outreach.campaignId(doc), campaign);
    const sample = problem ? null : campaign.render({ firstName: 'Amina', role: doc.audience.roles[0] }, { prefsHref: 'https://dumuwaks.co.ke/email-preferences' });
    res.json({ success: true, data: { report, problem, preview: sample && { subject: sample.subject, html: sample.html, text: sample.text } } });
  } catch (e) {
    fail(res, e);
  }
});

/** One copy to the admin's own inbox. Never to anyone else. */
router.post('/:id/proof', proofLimiter, byId, async (req, res) => {
  try {
    const doc = await Outreach.findById(req.params.id);
    if (!doc) return res.status(404).json({ success: false, message: 'Not found' });
    if (isPhone(doc)) return res.status(400).json({ success: false, message: 'There is no test send on WhatsApp or SMS. The preview shows the exact text people get.' });
    const problem = outreach.problem(doc);
    if (problem) return res.status(400).json({ success: false, message: `Fix this first: ${problem}.` });
    const me = await User.findById(req.user._id).select('email firstName').lean();
    const campaign = outreach.build(doc);
    const prefsHref = require('../services/email/consent').preferencesUrl('0'.repeat(24));
    const message = campaign.render({ firstName: me.firstName, role: doc.audience.roles[0] }, { prefsHref });
    await require('../services/email.service').sendEmail({
      to: me.email,
      ...message,
      subject: `[Test] ${message.subject}`,
      headers: sender.headersFor(prefsHref),
      meta: { kind: 'test', user: req.user._id, campaign: outreach.campaignId(doc) },
    });
    audit(req, 'outreach.proof', { detail: { id: String(doc._id) } });
    res.json({ success: true, message: `A test copy went to ${me.email}.` });
  } catch (e) {
    if (e.mailState) return res.status(502).json({ success: false, message: `The mail server did not take it (${e.mailState}).` });
    fail(res, e);
  }
});

/** Start (or resume). Needs the admin's authenticator code: this mails many people. */
router.post('/:id/start', [...byId.slice(0, 1), body('totp').isString().matches(/^\d{6}$/).withMessage('Enter the 6-digit code from your authenticator'), validate], async (req, res) => {
  const entry = { target: undefined, detail: { id: req.params.id } };
  try {
    const me = await User.findById(req.user._id).select('+twoFactorSecret');
    if (!me || !totpOk(me, req.body.totp)) {
      audit(req, 'outreach.start', { ...entry, result: 'refused', code: 'BAD_TOTP' });
      return res.status(403).json({ success: false, code: 'BAD_TOTP', message: 'That authenticator code is wrong or expired. Use the current one.' });
    }
    const doc = await Outreach.findById(req.params.id);
    if (!doc) return res.status(404).json({ success: false, message: 'Not found' });
    if (!EDITABLE.includes(doc.status)) return res.status(409).json({ success: false, message: `It is already ${doc.status}.` });
    const problem = problemOf(doc);
    if (problem) return res.status(400).json({ success: false, message: `Fix this first: ${problem}.` });
    if (isPhone(doc)) return startPhone(req, res, doc, me, entry);
    try {
      await (req.app.get('outreachPreflight') || preflight)();
    } catch (e) {
      audit(req, 'outreach.start', { ...entry, result: 'refused', code: 'MAIL_NOT_READY' });
      return res.status(503).json({ success: false, code: 'MAIL_NOT_READY', message: e.message });
    }
    const { report } = await sender.plan(outreach.campaignId(doc), outreach.build(doc));
    const updated = await Outreach.findOneAndUpdate(
      { _id: doc._id, status: { $in: EDITABLE } },
      { $set: { status: 'sending', startedBy: req.user._id, startedAt: doc.startedAt || new Date() }, $unset: { stoppedReason: 1 } },
      { returnDocument: 'after' }
    );
    if (!updated) return res.status(409).json({ success: false, message: 'Someone else changed it a moment ago. Reload.' });
    audit(req, 'outreach.start', { ...entry, detail: { id: String(doc._id), kind: doc.kind, people: report.total } });
    res.json({ success: true, data: await view(updated), message: `Sending to ${report.total} people, at most ${sender.DAILY_CAP} a day.` });
  } catch (e) {
    fail(res, e);
  }
});

const move = (action, from, to) => async (req, res) => {
  try {
    const doc = await Outreach.findOneAndUpdate({ _id: req.params.id, status: { $in: from } }, { $set: { status: to, stoppedReason: `${action} by an admin` } }, { returnDocument: 'after' });
    if (!doc) return res.status(409).json({ success: false, message: `Only a ${from.join(' or ')} email can be ${action}.` });
    audit(req, `outreach.${action === 'paused' ? 'pause' : 'cancel'}`, { detail: { id: String(doc._id) } });
    res.json({ success: true, data: await view(doc) });
  } catch (e) {
    fail(res, e);
  }
};
router.post('/:id/pause', byId, stopLine, move('paused', ['sending'], 'paused'));
router.post('/:id/cancel', byId, stopLine, move('cancelled', ['draft', 'sending', 'paused'], 'cancelled'));

/** WhatsApp: the line holds the queue, so pausing or cancelling here pauses it there first. */
async function stopLine(req, res, next) {
  try {
    const doc = await Outreach.findById(req.params.id).select('channel status line').lean();
    if (doc?.channel === 'whatsapp' && doc.line?.key && doc.status === 'sending') await line.pause(doc);
    return next();
  } catch (e) {
    if (e instanceof line.LineError) return res.status(502).json({ success: false, message: `${e.message} Nothing changed here; try again.` });
    return fail(res, e);
  }
}

// ---------- WhatsApp and SMS ----------

/** Counts here, then the line's own verdict for WhatsApp. No number or name reaches the browser. */
async function phonePlan(doc) {
  const problem = problemOf(doc);
  const down = channelDown(doc);
  const { report, people } = await phone.plan(doc, doc.channel);
  const data = { report, problem, channelDown: down, preview: problem ? null : { text: phone.sample(doc) } };
  if (doc.channel === 'whatsapp' && !down && people.length) {
    try {
      data.line = await line.preview(people);
    } catch (e) {
      data.lineError = e.message;
    }
  }
  return data;
}

async function startPhone(req, res, doc, me, entry) {
  const down = channelDown(doc);
  if (down) {
    audit(req, 'outreach.start', { ...entry, result: 'refused', code: 'CHANNEL_DOWN' });
    return res.status(503).json({ success: false, code: 'CHANNEL_DOWN', message: `${down}.` });
  }
  if (doc.channel === 'whatsapp' && doc.line?.key) {
    return res.status(409).json({ success: false, message: 'A WhatsApp campaign that stopped cannot be restarted. Write a new one: people it already reached are skipped for 14 days anyway.' });
  }
  const { report, people } = await phone.plan(doc, doc.channel);
  if (!people.length) return res.status(400).json({ success: false, message: 'Nobody in this group can get it. Open the preview to see why.' });
  let lineState = null;
  if (doc.channel === 'whatsapp') {
    try {
      lineState = await line.start({ doc, body: phone.forLine(doc.body), people, by: me.firstName || 'Admin' });
    } catch (e) {
      audit(req, 'outreach.start', { ...entry, result: 'failed', code: 'LINE' });
      if (e instanceof line.LineError) return res.status(e.status).json({ success: false, message: e.message });
      throw e;
    }
  }
  const set = { status: 'sending', startedBy: req.user._id, startedAt: doc.startedAt || new Date() };
  if (lineState) {
    set.line = { key: line.keyFor(doc), status: lineState.status, counts: lineState.counts, leftOut: lineState.leftOut, checkedAt: new Date() };
  }
  const updated = await Outreach.findOneAndUpdate({ _id: doc._id, status: { $in: EDITABLE } }, { $set: set, $unset: { stoppedReason: 1 } }, { returnDocument: 'after' });
  if (!updated) return res.status(409).json({ success: false, message: 'Someone else changed it a moment ago. Reload.' });
  audit(req, 'outreach.start', { ...entry, detail: { id: String(doc._id), kind: doc.kind, channel: doc.channel, people: report.total } });
  const message =
    doc.channel === 'whatsapp'
      ? `Handed to the 0799 line for ${people.length} people. It sends 30-90 s apart, 08:00-20:00, only to those it may reach.`
      : `Sending to ${report.total} people by SMS, at most ${require('../services/outreach/smsCampaign').dailyCap()} a day, 08:00-18:00.`;
  return res.json({ success: true, data: await view(updated), message });
}

/** The same check the command-line sender makes: DNS records and the mail login. */
async function preflight() {
  const { assertCanSend } = require('../scripts/send-campaign');
  const email = require('../services/email.service');
  const { checkMailDns } = require('../services/mail/dnsCheck');
  await assertCanSend({ checkMailDns, checkMail: email.checkMail });
}

// ---------- one email to one person ----------

router.post(
  '/direct/:id',
  directLimiter,
  [
    param('id').isMongoId(),
    body('subject').isString().trim().isLength({ min: 1, max: 120 }),
    body('message').isString().trim().isLength({ min: 1, max: 5000 }),
    validate,
  ],
  async (req, res) => {
    const entry = { target: req.params.id };
    try {
      const user = await sendDirect({ userId: req.params.id, subject: req.body.subject, message: req.body.message, by: req.user._id });
      audit(req, 'email.direct', { ...entry, detail: { subject: req.body.subject.slice(0, 120) } });
      res.json({ success: true, message: `Sent to ${user.firstName || 'them'}.` });
    } catch (e) {
      if (e.mailState) {
        audit(req, 'email.direct', { ...entry, result: 'failed', code: e.mailState });
        return res.status(502).json({ success: false, message: `The mail server did not take it (${e.mailState}).` });
      }
      if (e instanceof DirectEmailRefused) return res.status(e.status).json({ success: false, message: e.message });
      fail(res, e);
    }
  }
);

module.exports = router;
