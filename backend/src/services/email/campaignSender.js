const crypto = require('crypto');
const User = require('../../models/User');
const { CampaignSend, CampaignPace } = require('../../models/CampaignSend');
const { CAMPAIGNS, kenyaTime } = require('./campaigns');
const { preferencesUrl } = require('./consent');

/**
 * Sends one campaign, one person at a time. All the rules that protect people
 * live here, not in the command-line script, so no caller can skip them.
 */

const DAILY_CAP = 40;
const INTERVAL_MS = 20 * 1000;
const OPEN_HOUR = 8; // 08:00 up to, not including, 18:00 Kenyan time
const CLOSE_HOUR = 18;
const MAX_FAILURES_IN_A_ROW = 3;
const DAY_MS = 24 * 60 * 60 * 1000;

const RESERVED_DOMAIN = /@(?:.*\.)?(?:example\.[a-z.]+|[^@]*\.(?:example|test|invalid|localhost))$/i;
const FIELDS = 'firstName email role status deletedAt isEmailVerified notificationPreferences.email.marketing emailMarketingConsent contactChannels.email createdAt kyc.verified skills.category location.city location.county location.coordinates payoutDestination.method';

class CampaignRefused extends Error {
  constructor(reason) {
    super(`Campaign refused: ${reason}`);
    this.name = 'CampaignRefused';
    this.reason = reason;
  }
}

/**
 * A built-in campaign by id, or one an admin wrote (services/email/outreach.js),
 * passed in already built. Either way the same rules below apply to it.
 */
function getCampaign(id, given) {
  if (given) return given;
  const campaign = Object.prototype.hasOwnProperty.call(CAMPAIGNS, id) ? CAMPAIGNS[id] : null;
  if (!campaign) throw new CampaignRefused(`unknown campaign "${id}"`);
  return campaign;
}

/** Why this person must not get this campaign, or null. */
function skipReason(campaign, user) {
  if (!['customer', 'technician', 'corporate'].includes(user.role)) return 'staff';
  if (user.status !== 'active' || user.deletedAt) return 'inactive';
  if (!user.email) return 'no_email';
  if (RESERVED_DOMAIN.test(user.email)) return 'test_address';
  if (!campaign.roles.includes(user.role)) return 'other_role';
  // They chose not to be reached by email (services/contactPrefs.js)
  if (user.contactChannels?.email === false) return 'email_off';
  const outside = campaign.audience?.(user);
  if (outside) return outside;
  if (campaign.kind === 'marketing') {
    if (user.notificationPreferences?.email?.marketing !== true) return 'not_opted_in';
    // Anyone can type a stranger's address at sign-up and tick the box. Consent
    // counts once the address is proven: verified, or given from a link we mailed.
    if (!user.isEmailVerified && user.emailMarketingConsent?.givenVia !== 'email_link') return 'address_not_proven';
  }
  return null;
}

/** Who would get it and who would not. Counts only: no address leaves here. */
async function plan(id, given) {
  const campaign = getCampaign(id, given);
  const [users, rows] = await Promise.all([
    User.find({}).select(FIELDS).sort({ createdAt: 1 }).lean(),
    CampaignSend.find({ campaign: id }).select('user status').lean(),
  ]);
  const done = new Map(rows.map((r) => [String(r.user), r.status]));
  const report = { campaign: id, kind: campaign.kind, blocked: campaign.blocked?.() || null, toSend: {}, skipped: {}, total: 0 };
  const recipients = [];
  const add = (o, k) => { o[k] = (o[k] || 0) + 1; };
  for (const user of users) {
    const reason = skipReason(campaign, user) || (done.has(String(user._id)) ? `already_${done.get(String(user._id))}` : null);
    if (reason) add(report.skipped, reason);
    else {
      add(report.toSend, campaign.version(user));
      report.total++;
      recipients.push(user._id);
    }
  }
  return { report, recipients };
}

const headersFor = (prefsHref) => ({
  'List-Unsubscribe': `<${prefsHref}>`,
  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
});

/** Did the server clearly not take the mail? If not sure, the answer is no. */
function wasRefused(error) {
  if (['auth_failed', 'unconfigured'].includes(error.mailState)) return true;
  return ['ECONNREFUSED', 'ENOTFOUND', 'EDNS', 'EHOSTUNREACH', 'EENVELOPE', 'EUNCONFIGURED'].includes(error.code);
}

/**
 * Take the next sending slot, shared by every run. One atomic update, so two
 * runs together still keep to one mail per 20 s and 40 a day.
 * Returns { ok } | { wait: ms } | { capped: true }
 */
async function takeSlot(now) {
  const day = kenyaTime(now).ymd;
  const date = new Date(now);
  await CampaignPace.updateOne({ _id: 'pace' }, { $setOnInsert: { day, count: 0, nextAt: new Date(0) } }, { upsert: true }).catch((e) => {
    if (e.code !== 11000) throw e;
  });
  const taken = await CampaignPace.collection.findOneAndUpdate(
    { _id: 'pace', nextAt: { $lte: date }, $or: [{ day: { $ne: day } }, { count: { $lt: DAILY_CAP } }] },
    [{ $set: { count: { $cond: [{ $eq: ['$day', day] }, { $add: ['$count', 1] }, 1] }, day, nextAt: new Date(date.getTime() + INTERVAL_MS) } }]
  );
  if (taken) return { ok: true };
  const pace = await CampaignPace.findById('pace').lean();
  if (pace.day === day && pace.count >= DAILY_CAP) return { capped: true };
  return { wait: Math.max(250, pace.nextAt.getTime() - date.getTime()) };
}

/** Claim the person. False when another run, or an earlier one, has them. */
async function claim(id, user, version, now) {
  try {
    return await CampaignSend.create({ campaign: id, user: user._id, version, claimedAt: new Date(now) });
  } catch (e) {
    if (e.code === 11000) return null;
    throw e;
  }
}

/**
 * Send to one account. Reads the account again first, so a person who opted
 * out a second ago is skipped. There is deliberately no option to override this.
 */
async function sendToAccount(id, userId, { sendEmail, now, campaign: given }) {
  const campaign = getCampaign(id, given);
  const blocked = campaign.blocked?.();
  if (blocked) throw new CampaignRefused(blocked);
  const user = await User.findById(userId).select(FIELDS).lean();
  const reason = user ? skipReason(campaign, user) : 'gone';
  if (reason) throw new CampaignRefused(reason);

  let verifyToken;
  if (campaign.needsVerifyLink?.(user)) {
    verifyToken = crypto.randomBytes(32).toString('hex');
    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          emailVerificationToken: crypto.createHash('sha256').update(verifyToken).digest('hex'),
          emailVerificationExpires: new Date(new Date(now).getTime() + DAY_MS),
        },
      }
    );
  }
  const prefsHref = preferencesUrl(user._id);
  const result = await sendEmail({
    to: user.email,
    ...campaign.render(user, { now, prefsHref, verifyToken }),
    headers: headersFor(prefsHref),
    meta: { kind: `campaign_${campaign.kind}`, user: user._id, campaign: id },
  });
  if (verifyToken) await User.updateOne({ _id: user._id }, { $set: { emailVerificationSentAt: new Date(now) } });
  return result;
}

/**
 * Run a campaign for at most `limit` people.
 * clock and sleep are parameters so tests do not wait.
 */
async function runCampaign(id, { limit, sendEmail, campaign: given, retryRefused = false, clock = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onProgress = () => {} }) {
  const campaign = getCampaign(id, given);
  const blocked = campaign.blocked?.();
  if (blocked) throw new CampaignRefused(blocked);
  if (!(Number.isInteger(limit) && limit > 0)) throw new CampaignRefused('--limit must be a whole number above 0');

  // Production does not build indexes at boot. Without the unique index the
  // claim means nothing, so build it (or fail) before the first send.
  await CampaignSend.createIndexes();
  if (retryRefused) await CampaignSend.deleteMany({ campaign: id, status: 'refused' });

  const { recipients } = await plan(id, campaign);
  const out = { campaign: id, sent: 0, refused: 0, unknown: 0, skipped: 0, stopped: null };
  let failures = 0;

  for (const userId of recipients) {
    if (out.sent + out.refused + out.unknown >= limit) { out.stopped = 'limit'; break; }
    const user = await User.findById(userId).select(FIELDS).lean();
    if (!user || skipReason(campaign, user)) { out.skipped++; continue; }

    const row = await claim(id, user, campaign.version(user), clock());
    if (!row) { out.skipped++; continue; }

    // From here the claim is ours. Give it back if we stop before sending.
    let stop = null;
    try {
      for (;;) {
        const { hour } = kenyaTime(clock());
        if (hour < OPEN_HOUR || hour >= CLOSE_HOUR) { stop = 'outside_hours'; break; }
        const slot = await takeSlot(clock());
        if (slot.ok) break;
        if (slot.capped) { stop = 'daily_cap'; break; }
        await sleep(slot.wait);
      }
    } catch (e) {
      await CampaignSend.deleteOne({ _id: row._id });
      throw e;
    }
    if (stop) {
      await CampaignSend.deleteOne({ _id: row._id });
      out.stopped = stop;
      break;
    }

    let result;
    try {
      result = await sendToAccount(id, userId, { sendEmail, now: clock(), campaign });
    } catch (e) {
      if (e instanceof CampaignRefused) { // changed their mind while we waited
        await CampaignSend.deleteOne({ _id: row._id });
        out.skipped++;
        continue;
      }
      const status = wasRefused(e) ? 'refused' : 'unknown';
      await CampaignSend.updateOne({ _id: row._id }, { $set: { status, failure: e.mailState || e.code || e.name, finishedAt: new Date(clock()) } });
      out[status]++;
      onProgress({ ...out });
      if (++failures >= MAX_FAILURES_IN_A_ROW) { out.stopped = `${MAX_FAILURES_IN_A_ROW}_failures_in_a_row`; break; }
      continue;
    }
    failures = 0;
    out.sent++;
    await CampaignSend.updateOne({ _id: row._id }, { $set: { status: 'sent', messageId: result.messageId, finishedAt: new Date(clock()) } });
    onProgress({ ...out });
  }
  return out;
}

/**
 * Every version, to one inbox, with made-up people. It never reads an account,
 * so it cannot be used to mail someone who has not opted in as themselves.
 */
async function sendProof(address, { ids = Object.keys(CAMPAIGNS), sendEmail, now = Date.now() }) {
  const out = [];
  const nobody = '0'.repeat(24);
  for (const id of ids) {
    const campaign = getCampaign(id);
    const blocked = campaign.blocked?.();
    if (blocked) { out.push({ campaign: id, skipped: blocked }); continue; }
    const seen = new Set();
    for (const role of campaign.roles) {
      for (const isEmailVerified of [true, false]) {
        const sample = { firstName: 'Amina', role, isEmailVerified };
        const version = campaign.version(sample);
        if (seen.has(version)) continue;
        seen.add(version);
        const prefsHref = preferencesUrl(nobody);
        const message = campaign.render(sample, { now, prefsHref, verifyToken: 'sample-link-only' });
        await sendEmail({ to: address, ...message, subject: `[Proof: ${id}, ${version}] ${message.subject}`, headers: headersFor(prefsHref), meta: { kind: 'test', campaign: id } });
        out.push({ campaign: id, version, sent: true });
      }
    }
  }
  return out;
}

module.exports = { plan, runCampaign, sendToAccount, sendProof, skipReason, takeSlot, headersFor, CampaignRefused, DAILY_CAP, INTERVAL_MS, OPEN_HOUR, CLOSE_HOUR };
