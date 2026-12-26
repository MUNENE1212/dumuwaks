/**
 * How a person wants to be reached, and what a provider wants to be called.
 *
 * contactChannels: the channels DumuWaks, its staff and customers may use to
 * reach this person about their work and account. Chosen at sign-up, changed in
 * settings. Unset means "not chosen yet", which counts as on (the old default),
 * so nobody already signed up loses booking updates. At least one stays on.
 *
 * Messages that keep an account safe (verification, password reset, payout
 * codes) are not "contact": they go whatever is chosen here.
 *
 * providerTitle: "technician", "fundi", "service provider", "pro" mean the same
 * here; each provider picks the word, or their own ("Photographer").
 */

const CHANNELS = ['email', 'whatsapp', 'sms', 'call'];
const CHANNEL_LABELS = { email: 'Email', whatsapp: 'WhatsApp', sms: 'SMS', call: 'Phone call' };
const TITLES = ['technician', 'fundi', 'service provider', 'pro'];
const TITLE_MAX = 40;
const SOURCES = ['register', 'settings', 'staff'];

class ContactPrefsError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
    this.code = 'BAD_CONTACT_PREFS';
  }
}

/** True unless the person turned this channel off. */
const channelOn = (user, channel) => user?.contactChannels?.[channel] !== false;

/** The channels a person can be reached on, in a fixed order. */
const channelsOf = (user) => CHANNELS.filter((c) => channelOn(user, c));

/**
 * { email: true, whatsapp: false, ... } from a request body. Every channel must
 * be a boolean when given; missing ones keep `current` (or on). Refuses all off.
 */
function readChannels(input, current = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new ContactPrefsError('Choose how we may reach you');
  const out = {};
  for (const c of CHANNELS) {
    const v = input[c];
    if (v === undefined) out[c] = current?.[c] !== false;
    else if (typeof v === 'boolean') out[c] = v;
    else throw new ContactPrefsError(`${CHANNEL_LABELS[c]} must be on or off`);
  }
  for (const k of Object.keys(input)) {
    if (!CHANNELS.includes(k)) throw new ContactPrefsError('Unknown contact channel');
  }
  if (!CHANNELS.some((c) => out[c])) throw new ContactPrefsError('Keep at least one way to reach you');
  return out;
}

/** The $set for a channel change, recording when and where it was made. */
const channelsUpdate = (channels, via) => ({
  ...Object.fromEntries(CHANNELS.map((c) => [`contactChannels.${c}`, channels[c]])),
  'contactChannels.updatedAt': new Date(),
  'contactChannels.updatedVia': SOURCES.includes(via) ? via : 'settings',
});

/**
 * A title as stored: one of TITLES, or the provider's own word(s): letters,
 * spaces, "&", "'", "-", "/" and ".", 2-40 characters. Empty clears it.
 */
function readTitle(v) {
  if (v === null || v === '') return null;
  if (typeof v !== 'string') throw new ContactPrefsError('What you are called must be text');
  const t = v.replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (TITLES.includes(t.toLowerCase())) return t.toLowerCase();
  if (t.length < 2 || t.length > TITLE_MAX || !/^[\p{L}][\p{L}\p{M} &'\-/.]*$/u.test(t)) {
    throw new ContactPrefsError(`Use 2 to ${TITLE_MAX} letters for what you are called`);
  }
  return t;
}

module.exports = {
  CHANNELS,
  CHANNEL_LABELS,
  TITLES,
  TITLE_MAX,
  ContactPrefsError,
  channelOn,
  channelsOf,
  readChannels,
  channelsUpdate,
  readTitle,
};
