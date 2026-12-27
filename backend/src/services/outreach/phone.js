const User = require('../../models/User');
const brand = require('../../config/brand');
const { toWhatsAppNumber } = require('../../utils/phone');
const outreach = require('../email/outreach');

/**
 * Who a WhatsApp or SMS campaign may go to, and what it may say. Shared by
 * the WhatsApp path (the 0799 line decides the rest, lineCampaigns.js) and the
 * SMS path (smsCampaign.js), so both refuse for the same reasons.
 *
 * The law (Data Protection Act 2019, s.37 direct marketing) and WhatsApp's own
 * rules point the same way:
 *   - service messages only: about the person's own account or work with us,
 *     which they agreed to be contacted about at sign-up. Offers stay on email,
 *     to people who opted in to offers there;
 *   - never to someone who turned this channel off (contactChannels);
 *   - every message says it is DumuWaks and how to stop;
 *   - links only to our own site; only {first name} is filled in.
 *
 * WhatsApp consent, as the director chose (2026-12-27): people who chose
 * WhatsApp, or who wrote to 0799 within 90 days. We pass `whatsappOptIn` only
 * for an explicit choice; the line checks the rest.
 */

const LIMITS = { whatsapp: 1000, sms: 300 };
const FIELDS =
  'firstName phoneNumber role status deletedAt contactChannels createdAt isEmailVerified kyc.verified skills.category location.city location.county location.coordinates payoutDestination.method';

/** Why this person must not get this phone campaign, or null. */
function skipReason(doc, user, channel) {
  if (!['customer', 'technician', 'corporate'].includes(user.role)) return 'staff';
  if (user.status !== 'active' || user.deletedAt) return 'inactive';
  if (!doc.audience.roles.includes(user.role)) return 'other_role';
  if (user.contactChannels?.[channel] === false) return `${channel}_off`;
  const number = toWhatsAppNumber(user.phoneNumber);
  if (!number) return 'no_phone';
  // Our own line: staff test accounts share it, and it must not message itself
  if (number === brand.whatsappNumber) return 'our_number';
  return outreach.audienceReason(doc, user);
}

/**
 * The people a phone campaign would go to, and counts of everyone it would not.
 * `people` holds phone numbers: it is for the line or the SMS sender, never a
 * response to the browser.
 */
async function plan(doc, channel) {
  const users = await User.find({ role: { $in: doc.audience.roles } }).select(FIELDS).sort({ createdAt: 1 }).lean();
  const report = { channel, toSend: {}, skipped: {}, total: 0 };
  const people = [];
  const seen = new Set();
  for (const user of users) {
    let reason = skipReason(doc, user, channel);
    const number = reason ? null : toWhatsAppNumber(user.phoneNumber);
    if (!reason && seen.has(number)) reason = 'same_number'; // one number, one message
    if (reason) {
      report.skipped[reason] = (report.skipped[reason] || 0) + 1;
      continue;
    }
    seen.add(number);
    report.toSend[user.role] = (report.toSend[user.role] || 0) + 1;
    report.total += 1;
    people.push({
      user: user._id,
      phone: number,
      name: user.firstName || '',
      role: user.role === 'technician' ? 'provider' : 'customer',
      whatsappOptIn: user.contactChannels?.whatsapp === true,
    });
  }
  return { report, people };
}

const FILL = /\{\s*first ?name\s*\}/gi;

/** A link without the punctuation that ends its sentence, without a regular expression. */
function bareLink(l) {
  let i = l.length;
  while (i > 0 && ').,!?'.includes(l[i - 1])) i--;
  return l.slice(0, i);
}

/** Why this text cannot go on this channel, or null. */
function textProblem(doc, channel) {
  const body = String(doc.body || '').trim();
  if (!body) return 'the message is empty';
  if (body.length > LIMITS[channel]) return `a ${channel === 'sms' ? 'text message' : 'WhatsApp message'} must be under ${LIMITS[channel]} characters`;
  const fills = (body.replace(FILL, '').match(/\{[^{}\n]{0,40}\}/g) || []);
  if (fills.length) return `only {first name} can be filled in; remove ${fills[0]}`;
  const links = body.match(/https?:\/\/\S+/gi) || [];
  if (links.some((l) => !outreach.ownLink(bareLink(l)))) return 'links may only go to https://dumuwaks.co.ke';
  if (/\bwww\.\S+/i.test(body.replace(/https?:\/\/\S+/gi, ''))) return 'write links in full, starting with https://dumuwaks.co.ke';
  return null;
}

/** Why this phone campaign cannot be sent as written, or null. */
function problem(doc) {
  const channel = doc.channel;
  if (doc.kind !== 'service') {
    return 'WhatsApp and SMS carry service messages only; send offers by email to people who agreed to them';
  }
  if (!doc.audience?.roles?.length) return 'choose at least one group of people';
  return textProblem(doc, channel);
}

/** The text for the line, which adds "*DumuWaks*" first and the STOP line: {first name} becomes {name}. */
const forLine = (body) => String(body).trim().replace(FILL, '{name}');

/** One person's SMS, with who it is from and how to stop. */
function smsText(body, firstName, optOut) {
  const text = String(body).trim().replace(FILL, firstName || 'there');
  return `DumuWaks: ${text}\n${optOut}`;
}

/** What one person would see, for the preview (WhatsApp as the line builds it). */
function sample(doc, firstName = 'Amina') {
  if (doc.channel === 'sms') return smsText(doc.body, firstName, process.env.SMS_OPT_OUT_TEXT || '[how to stop: set by the SMS provider]');
  return `*DumuWaks*\n${String(doc.body).trim().replace(FILL, firstName)}\n\nReply STOP to stop these messages.`;
}

module.exports = { plan, skipReason, problem, textProblem, forLine, smsText, sample, LIMITS };
