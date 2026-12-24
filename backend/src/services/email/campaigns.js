const t = require('./templates');

/**
 * Campaign emails. Two kinds, kept apart:
 *   service    about the person's own account; no offers. Any active account.
 *   marketing  anything promotional. Only accounts that opted in
 *              (enforced in campaignSender.js, not here).
 *
 * Wording rule: never "verified technicians", "rated" or "escrow" until they
 * are true. tests/campaigns.test.js checks every version.
 */

const EAT_MS = 3 * 60 * 60 * 1000; // Kenya has no daylight saving
/** { ymd: '2026-12-26', md: 1226, hour: 0-23 } in Kenyan time. */
function kenyaTime(now) {
  const d = new Date(new Date(now).getTime() + EAT_MS);
  return { ymd: d.toISOString().slice(0, 10), md: (d.getUTCMonth() + 1) * 100 + d.getUTCDate(), hour: d.getUTCHours() };
}

/** Christmas 1-26 December, New Year 27 December-10 January, otherwise nothing. */
function seasonLine(now) {
  const { md } = kenyaTime(now);
  if (md >= 1201 && md <= 1226) return 'Merry Christmas to you and your family from all of us at DumuWaks.';
  if (md >= 1227 || md <= 110) return 'Happy New Year from all of us at DumuWaks. We wish you a good year of work and rest.';
  return null;
}

/** Build the HTML and text parts from one list of blocks, so they cannot differ. */
function compose({ subject, preheader, heading, blocks, why, prefsHref }) {
  const html = [];
  const text = [heading, ''];
  for (const b of blocks.filter(Boolean)) {
    if (b.p) {
      html.push(t.p(t.esc(b.p)));
      text.push(b.p, '');
    } else if (b.list) {
      html.push(`<ol style="margin:0 0 12px 20px;padding:0;">${b.list.map((s) => `<li style="margin:0 0 6px 0;">${t.esc(s)}</li>`).join('')}</ol>`);
      text.push(...b.list.map((s, i) => `${i + 1}. ${s}`), '');
    } else if (b.button) {
      html.push(t.button(b.href, b.button));
      text.push(`${b.button}: ${b.href}`, '');
    } else if (b.link) {
      html.push(t.p(`<a href="${t.esc(b.href)}" style="color:#1d1811;font-weight:bold;">${t.esc(b.link)}</a>`));
      text.push(`${b.link}: ${b.href}`, '');
    }
  }
  return {
    subject,
    html: t.layout({ preheader, heading, bodyHtml: html.join('\n'), why, prefsHref }),
    text: text.join('\n').trimEnd() + '\n' + t.textFooter(why, prefsHref),
  };
}

const isTech = (user) => user.role === 'technician';
const hi = (user) => `Hi ${t.plain(user.firstName) || 'there'},`;

const CAMPAIGNS = {
  'account-works': {
    kind: 'service',
    roles: ['customer', 'technician', 'corporate'],
    needsVerifyLink: (user) => !user.isEmailVerified,
    version: (user) => `${isTech(user) ? 'technician' : 'customer'}-${user.isEmailVerified ? 'verified' : 'unverified'}`,
    render(user, { now, prefsHref, verifyToken }) {
      const season = seasonLine(now);
      return compose({
        subject: 'Your DumuWaks account works again',
        preheader: 'Our emails were not reaching you. That is fixed.',
        heading: 'Your account works again',
        blocks: [
          { p: hi(user) },
          { p: 'Our emails were not reaching you. That is fixed. We are sorry for the trouble.' },
          !user.isEmailVerified && { p: 'Please confirm that this is your email address. The link works for 24 hours. After that, log in and ask for a new one.' },
          !user.isEmailVerified && { button: 'Confirm my email', href: t.link('/verify-email', verifyToken) },
          isTech(user) && { p: 'Three things help customers find you:' },
          isTech(user) && { list: ['Add your skills.', 'Add the area you work in.', 'Send your ID so our staff can check it.'] },
          isTech(user) && { [user.isEmailVerified ? 'button' : 'link']: 'Complete my profile', href: t.link('/settings') },
          !isTech(user) && user.isEmailVerified && { p: 'You can log in with the same email and password as before.' },
          !isTech(user) && user.isEmailVerified && { button: 'Log in', href: t.link('/login') },
          { p: 'Would you like news from DumuWaks by email? We only send it if you say yes.' },
          { link: 'Choose yes or no', href: prefsHref },
          season && { p: season },
        ],
        why: 'You got this email because you have a DumuWaks account.',
        prefsHref,
      });
    },
  },

  'fundi-january': {
    kind: 'marketing',
    roles: ['technician'],
    version: () => 'technician',
    render(user, { now, prefsHref }) {
      const season = seasonLine(now);
      return compose({
        subject: 'Fundi, anza mwaka na kazi',
        preheader: 'Add your skills and your area so customers can find you.',
        heading: 'Fundi, anza mwaka na kazi',
        blocks: [
          { p: hi(user) },
          { p: 'We are getting ready to open DumuWaks to customers around Ruiru, Juja and Thika Road. Being listed is free.' },
          { p: 'Before then, please:' },
          { list: ['Add your skills.', 'Add the area you work in.', 'Send your ID so our staff can check it.'] },
          { button: 'Complete my profile', href: t.link('/settings') },
          { p: 'Do you know another good fundi? Send them this link:' },
          { link: 'Join DumuWaks', href: t.link('/register?role=technician') },
          season && { p: season },
        ],
        why: 'You got this email because you asked for news from DumuWaks.',
        prefsHref,
      });
    },
  },

  'customer-launch': {
    kind: 'marketing',
    roles: ['customer', 'corporate'],
    // Off until the customer gate in the launch plan is met.
    blocked: (env = process.env) => (env.CUSTOMER_LAUNCH === 'true' ? null : 'CUSTOMER_LAUNCH is not true'),
    version: () => 'customer',
    render(user, { now, prefsHref }) {
      const season = seasonLine(now);
      return compose({
        subject: 'Need a fundi near you?',
        preheader: 'Tell us what needs fixing.',
        heading: 'Need a fundi near you?',
        blocks: [
          { p: hi(user) },
          { p: 'DumuWaks is open around Ruiru, Juja and Thika Road. Tell us what needs fixing and where, and choose a fundi near you.' },
          { button: 'Book a fundi', href: t.link('/booking-flow') },
          season && { p: season },
        ],
        why: 'You got this email because you asked for news from DumuWaks.',
        prefsHref,
      });
    },
  },
};

module.exports = { CAMPAIGNS, seasonLine, kenyaTime, compose };
