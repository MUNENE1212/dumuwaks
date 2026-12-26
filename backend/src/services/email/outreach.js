const Outreach = require('../../models/Outreach');
const t = require('./templates');
const { compose } = require('./campaigns');

/**
 * Turns an Outreach the admin wrote into the campaign shape campaignSender.js
 * sends. The admin writes plain text; it is escaped like every other email, so
 * nothing typed in the dashboard becomes HTML. A button may only point at our
 * own site, so an email from us never sends people somewhere else.
 */

const OWN_HOSTS = new Set(['dumuwaks.co.ke', 'www.dumuwaks.co.ke']);
const ID_PREFIX = 'outreach:';

function ownLink(href) {
  if (!href) return null;
  try {
    const u = new URL(href);
    return u.protocol === 'https:' && OWN_HOSTS.has(u.hostname) && !u.username && !u.password ? u.toString() : null;
  } catch {
    return null;
  }
}

const paragraphs = (body) =>
  String(body || '')
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((s) => s.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean);

/** "Hi {first name}," at the start of a paragraph becomes the person's name. */
const personal = (text, user) => text.replace(/\{first ?name\}/gi, t.plain(user.firstName) || 'there');

const WHY = {
  service: 'You get this email because you have a DumuWaks account. It is about our service, not an offer.',
  marketing: 'You get this email because you asked for news and offers from DumuWaks.',
};

function audienceReason(doc, user) {
  const a = doc.audience || {};
  if (a.emailVerifiedOnly && !user.isEmailVerified) return 'not_in_audience';
  if (a.idCheckedOnly && !(user.role === 'technician' && user.kyc?.verified)) return 'not_in_audience';
  const joined = user.createdAt ? new Date(user.createdAt).getTime() : 0;
  if (a.joinedAfter && joined < new Date(a.joinedAfter).getTime()) return 'not_in_audience';
  if (a.joinedBefore && joined >= new Date(a.joinedBefore).getTime()) return 'not_in_audience';
  if (a.categories?.length) {
    const offers = new Set((user.skills || []).map((s) => s.category));
    if (user.role !== 'technician' || !a.categories.some((c) => offers.has(c))) return 'not_in_audience';
  }
  if (a.places?.length) {
    const here = [user.location?.city, user.location?.county].filter(Boolean).map((v) => v.trim().toLowerCase());
    if (!a.places.some((p) => here.includes(p.trim().toLowerCase()))) return 'not_in_audience';
  }
  if (a.missing?.length) {
    if (user.role !== 'technician') return 'not_in_audience';
    const left = stepsLeft(user);
    if (!a.missing.some((m) => left.includes(m))) return 'not_in_audience';
  }
  return null;
}

/** What a provider has not done yet (same steps as the launch list). */
function stepsLeft(u) {
  const coords = u.location?.coordinates;
  const done = {
    email: Boolean(u.isEmailVerified),
    work: Boolean(u.skills?.length),
    area: Boolean(coords?.length === 2 && coords.some((n) => n !== 0)),
    id: Boolean(u.kyc?.verified),
    payout: Boolean(u.payoutDestination?.method),
  };
  return Object.keys(done).filter((k) => !done[k]);
}

/** Why this outreach cannot be sent as written, or null. */
function problem(doc) {
  if (!doc.subject || !doc.heading || !paragraphs(doc.body).length) return 'subject, heading and message are all needed';
  if (!doc.audience?.roles?.length) return 'choose at least one group of people';
  if (doc.button?.href && !ownLink(doc.button.href)) return 'the button may only link to https://dumuwaks.co.ke';
  if (doc.button?.href && !doc.button.label) return 'the button needs a label';
  return null;
}

function build(doc) {
  const href = ownLink(doc.button?.href);
  return {
    kind: doc.kind,
    roles: doc.audience.roles,
    audience: (user) => audienceReason(doc, user),
    blocked: () => problem(doc),
    version: (user) => user.role,
    render(user, { prefsHref }) {
      return compose({
        subject: doc.subject,
        preheader: paragraphs(doc.body)[0].slice(0, 120),
        heading: doc.heading,
        blocks: [...paragraphs(doc.body).map((p) => ({ p: personal(p, user) })), href && { button: doc.button.label, href }],
        why: WHY[doc.kind],
        prefsHref,
      });
    },
  };
}

const campaignId = (doc) => `${ID_PREFIX}${doc._id}`;

async function load(id) {
  return Outreach.findById(id);
}

module.exports = { build, problem, campaignId, ownLink, paragraphs, load, audienceReason, stepsLeft, ID_PREFIX, WHY };
