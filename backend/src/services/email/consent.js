const crypto = require('crypto');
const User = require('../../models/User');
const { clientUrl } = require('../../config/clientUrl');

/**
 * Consent to marketing email.
 *
 * notificationPreferences.email.marketing is the switch.
 * emailMarketingConsent records when and where it was given or withdrawn.
 * Every change goes through setMarketingConsent, so the two cannot disagree.
 *
 * The link in an email carries a signed token instead of a login. It can only
 * change this one preference, and it does not expire: an unsubscribe link in
 * an old email must keep working.
 */

const SOURCES = ['register', 'settings', 'email_link', 'one_click'];

const key = () => {
  const secret = process.env.EMAIL_PREFS_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error('EMAIL_PREFS_SECRET or JWT_SECRET must be set');
  // Derived, so a preferences token is never valid as anything else signed with JWT_SECRET.
  return crypto.createHmac('sha256', secret).update('email-preferences-v1').digest();
};
const mac = (id) => crypto.createHmac('sha256', key()).update(id).digest('base64url');

/** <user id>.<signature>: safe in a URL path. */
const preferencesToken = (userId) => `${userId}.${mac(String(userId))}`;

/** The user id, or null when the token was altered or is not ours. */
function readPreferencesToken(token) {
  const m = /^([a-f0-9]{24})\.([A-Za-z0-9_-]{43})$/.exec(String(token || ''));
  if (!m) return null;
  const given = Buffer.from(m[2]);
  const expected = Buffer.from(mac(m[1]));
  return given.length === expected.length && crypto.timingSafeEqual(given, expected) ? m[1] : null;
}

const preferencesUrl = (userId) => `${clientUrl()}/api/v1/email/preferences/${preferencesToken(userId)}`;

/** Fields for a new account. Only a real `true` counts as consent. */
const consentForNewUser = (optIn, source, now = new Date()) =>
  optIn === true
    ? { 'notificationPreferences.email.marketing': true, 'emailMarketingConsent.givenAt': now, 'emailMarketingConsent.givenVia': source }
    : {};

/** Turn marketing email on or off. Repeating a choice keeps the first date. */
async function setMarketingConsent(userId, optIn, source, now = new Date()) {
  if (typeof optIn !== 'boolean') throw new TypeError('optIn must be a boolean');
  if (!SOURCES.includes(source)) throw new TypeError('unknown consent source');
  const on = 'notificationPreferences.email.marketing';
  const set = optIn
    ? { [on]: true, 'emailMarketingConsent.givenAt': now, 'emailMarketingConsent.givenVia': source }
    : { [on]: false, 'emailMarketingConsent.withdrawnAt': now, 'emailMarketingConsent.withdrawnVia': source };
  await User.updateOne({ _id: userId, [on]: { $ne: optIn } }, { $set: set });
  // An opt-out from someone who never opted in is still worth recording once.
  if (!optIn) {
    await User.updateOne(
      { _id: userId, 'emailMarketingConsent.withdrawnAt': { $exists: false } },
      { $set: { 'emailMarketingConsent.withdrawnAt': now, 'emailMarketingConsent.withdrawnVia': source } }
    );
  }
}

module.exports = { SOURCES, preferencesToken, readPreferencesToken, preferencesUrl, consentForNewUser, setMarketingConsent };
