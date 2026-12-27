/**
 * The SMS provider, behind one small interface, so a new one is a new entry
 * here and nothing else changes:
 *
 *   { configured(): boolean, send(to, text): Promise<{ id?: string }> }
 *
 * `send` resolves when the provider accepted the message and throws when it
 * did not. Off until SMS_PROVIDER names a provider whose settings are present.
 *
 *   SMS_PROVIDER=africastalking   AT_USERNAME, AT_API_KEY, AT_SENDER_ID
 *
 * Campaigns also need SMS_OPT_OUT_TEXT: how to stop, as the provider's
 * opt-out shortcode works (e.g. "STOP? Dial *456*9*5#"). Kenyan rules require
 * a free way to opt out on every promotional or bulk text.
 */

const PROVIDERS = {
  africastalking: {
    label: "Africa's Talking",
    configured: () => Boolean(process.env.AT_USERNAME && process.env.AT_API_KEY),
    send: async (to, text) => {
      const r = await require('../sms.service').sendSMS(to, text);
      const id = r?.result?.SMSMessageData?.Recipients?.[0]?.messageId;
      return { id: id || undefined };
    },
  },
};

let override = null;

/** The provider in use, or null when SMS is off. */
function current() {
  if (override) return override;
  const name = String(process.env.SMS_PROVIDER || '').trim().toLowerCase();
  const p = Object.prototype.hasOwnProperty.call(PROVIDERS, name) ? PROVIDERS[name] : null;
  return p && p.configured() ? { name, ...p } : null;
}

/** Why SMS campaigns cannot go out now, or null. */
function notReady() {
  if (!current()) return 'SMS is not connected yet: choose a provider (SMS_PROVIDER) and add its settings';
  if (!String(process.env.SMS_OPT_OUT_TEXT || '').trim()) return 'SMS needs the provider\'s opt-out instructions first (SMS_OPT_OUT_TEXT)';
  return null;
}

module.exports = {
  current,
  notReady,
  optOut: () => String(process.env.SMS_OPT_OUT_TEXT || '').trim(),
  PROVIDERS,
  _setProvider: (p) => {
    override = p;
  },
};
