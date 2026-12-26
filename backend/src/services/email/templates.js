/**
 * Transactional email templates: one branded layout, an HTML part and a
 * plain-text part for every message, no tracking pixels.
 *
 * Every value that came from a person (names, addresses, booking text) goes
 * through esc() before it touches HTML. Links are built here from
 * CLIENT_WEB_URL (config/clientUrl) so a wrong host shows up in one place.
 *
 * Colours: amber #e8a317 is the brand's action colour; text on it is the
 * dark ink #14110c because white on amber fails contrast. The card is light
 * with dark text so it survives clients that force or invert dark mode.
 */

const brand = require('../../config/brand');
const { clientUrl } = require('../../config/clientUrl');

const AMBER = '#e8a317';
const ON_AMBER = '#14110c';
const INK = '#1d1811';
const MUTED = '#5b5246';

/** HTML-escape anything a person typed. */
function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Plain text: strip control characters and keep it on one line. */
function plain(value) {
  return String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim();
}

const firstName = (user) => plain(user?.firstName) || 'there';

/** A link built from CLIENT_WEB_URL. `path` is ours; only `token` varies, and it is URL-encoded. */
function link(path, token) {
  return `${clientUrl()}${path}${token ? `/${encodeURIComponent(token)}` : ''}`;
}

function button(href, label) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;">
  <tr><td style="background:${AMBER};border-radius:4px;">
    <a href="${esc(href)}" style="display:inline-block;padding:14px 24px;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;color:${ON_AMBER};text-decoration:none;">${esc(label)}</a>
  </td></tr></table>`;
}

/**
 * The one layout. `paragraphs` are already-safe HTML fragments built by the
 * templates below; `why` says in one line why the person got this email.
 * `prefsHref` (campaign mail only) adds the visible unsubscribe link.
 */
function layout({ preheader, heading, bodyHtml, why, prefsHref }) {
  const support = brand.supportEmail();
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(heading)}</title>
</head>
<body style="margin:0;padding:0;background:#f4f1ea;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f4f1ea;">
<tr><td align="center" style="padding:16px 8px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border-top:4px solid ${AMBER};">
    <tr><td style="padding:24px 20px 8px 20px;">
      <img src="${esc(brand.logoUrl)}" width="140" alt="DumuWaks" style="display:block;border:0;max-width:140px;height:auto;">
    </td></tr>
    <tr><td style="padding:8px 20px 24px 20px;font-family:Arial,Helvetica,sans-serif;font-size:16px;line-height:1.5;color:${INK};">
      <h1 style="margin:0 0 16px 0;font-size:22px;line-height:1.3;color:${INK};">${esc(heading)}</h1>
      ${bodyHtml}
    </td></tr>
    <tr><td style="padding:16px 20px 24px 20px;border-top:1px solid #e6e0d4;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5;color:${MUTED};">
      Need help? Email <a href="mailto:${esc(support)}" style="color:${INK};">${esc(support)}</a>
      or WhatsApp <a href="${esc(brand.whatsappHelpLink('EMAIL'))}" style="color:${INK};">${esc(brand.whatsappDisplay)}</a>.<br>
      ${esc(why)}<br>
      ${prefsHref ? `<a href="${esc(prefsHref)}" style="color:${INK};">Unsubscribe or change your choice</a><br>\n      ` : ''}DumuWaks, an Emen Tech product &middot; <a href="${esc(brand.siteUrl)}" style="color:${MUTED};">dumuwaks.co.ke</a>
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;
}

function textFooter(why, prefsHref) {
  return [
    '',
    '--',
    `Need help? Email ${brand.supportEmail()} or WhatsApp ${brand.whatsappDisplay} (${brand.whatsappHelpLink('EMAIL')}).`,
    why,
    ...(prefsHref ? [`Unsubscribe or change your choice: ${prefsHref}`] : []),
    'DumuWaks, an Emen Tech product · https://dumuwaks.co.ke',
  ].join('\n');
}

const p = (html) => `<p style="margin:0 0 12px 0;">${html}</p>`;
const fallbackLink = (href) =>
  p(`Or copy this link into your browser:<br><span style="word-break:break-all;color:${MUTED};">${esc(href)}</span>`);

// ---------------------------------------------------------------------------

function verification(user, token) {
  const href = link('/verify-email', token);
  const why = 'You got this email because someone signed up to DumuWaks with this address. If it was not you, ignore it.';
  return {
    subject: 'Confirm your email for DumuWaks',
    html: layout({
      preheader: 'One tap to confirm your email address.',
      heading: 'Confirm your email',
      bodyHtml:
        p(`Hi ${esc(firstName(user))},`) +
        p('Tap the button to confirm this is your email address. The link works for 24 hours.') +
        button(href, 'Confirm my email') +
        fallbackLink(href),
      why,
    }),
    text: [
      `Hi ${firstName(user)},`,
      '',
      'Confirm this is your email address by opening this link (it works for 24 hours):',
      href,
      textFooter(why),
    ].join('\n'),
  };
}

function passwordReset(user, token) {
  const href = link('/reset-password', token);
  const why = 'You got this email because someone asked to reset the DumuWaks password for this address. If it was not you, ignore it: your password stays the same.';
  return {
    subject: 'Reset your DumuWaks password',
    html: layout({
      preheader: 'Set a new password. The link works for 1 hour.',
      heading: 'Reset your password',
      bodyHtml:
        p(`Hi ${esc(firstName(user))},`) +
        p('Tap the button to choose a new password. The link works for 1 hour and only once.') +
        button(href, 'Choose a new password') +
        fallbackLink(href),
      why,
    }),
    text: [
      `Hi ${firstName(user)},`,
      '',
      'Choose a new password here (the link works for 1 hour and only once):',
      href,
      textFooter(why),
    ].join('\n'),
  };
}

const STAFF_LINK = {
  invite: ['Your DumuWaks staff account', 'You have been given a DumuWaks staff account. Choose a password to start.'],
  handover: ['A DumuWaks staff account is now yours', 'This DumuWaks staff account has been handed over to you. Choose a new password to start. The previous person can no longer sign in.'],
  reset: ['Choose a new DumuWaks password', 'An admin has reset the password on your DumuWaks staff account. Your old password no longer works. Choose a new one.'],
};

function staffLink(user, token, kind) {
  const [heading, intro] = STAFF_LINK[kind];
  const href = link('/reset-password', token);
  const why = 'You got this email because a DumuWaks admin manages this staff account. If you do not work with DumuWaks, ignore it.';
  const then = user.role === 'admin' ? 'After you sign in we ask you to set up two-step login. Have an authenticator app ready on your phone.' : null;
  const late = 'The link works for 1 hour and only once. If it has expired, ask an admin for a new one.';
  return {
    subject: heading,
    html: layout({
      preheader: intro,
      heading,
      bodyHtml: p(`Hi ${esc(firstName(user))},`) + p(esc(intro)) + button(href, 'Choose a password') + p(late) + (then ? p(then) : '') + fallbackLink(href),
      why,
    }),
    text: [`Hi ${firstName(user)},`, '', intro, href, '', late, ...(then ? ['', then] : []), textFooter(why)].join('\n'),
  };
}

/** An account a member of staff made for someone: choose a password to start. */
function accountMade(user, token) {
  const href = link('/reset-password', token);
  const provider = user.role === 'technician';
  const heading = 'Your DumuWaks account is ready';
  const intro = provider
    ? 'We made you a DumuWaks account, as we agreed, so customers can find and book you. Choose a password to sign in, then add your work and photos.'
    : 'We made you a DumuWaks account, as we agreed, so you can book and follow your jobs. Choose a password to sign in.';
  const late = 'The link works for 3 days and only once. If it has expired, use "Forgot password" on the sign-in page.';
  const why = 'You got this email because a member of the DumuWaks team made an account for this address. If you did not ask for one, ignore it and nothing more will happen.';
  return {
    subject: heading,
    html: layout({
      preheader: intro,
      heading,
      bodyHtml: p(`Hi ${esc(firstName(user))},`) + p(esc(intro)) + button(href, 'Choose a password') + p(esc(late)) + fallbackLink(href),
      why,
    }),
    text: [`Hi ${firstName(user)},`, '', intro, href, '', late, textFooter(why)].join('\n'),
  };
}

function passwordChanged(user) {
  const href = link('/forgot-password');
  const why = 'You got this email because the password on your DumuWaks account was changed.';
  return {
    subject: 'Your DumuWaks password was changed',
    html: layout({
      preheader: 'If this was you, there is nothing to do.',
      heading: 'Your password was changed',
      bodyHtml:
        p(`Hi ${esc(firstName(user))},`) +
        p('The password on your DumuWaks account was just changed, and every device that was logged in has been logged out.') +
        p('If this was you, there is nothing to do. If it was not, reset your password now and tell us on WhatsApp.') +
        button(href, 'Reset my password'),
      why,
    }),
    text: [
      `Hi ${firstName(user)},`,
      '',
      'The password on your DumuWaks account was just changed, and every device that was logged in has been logged out.',
      'If this was you, there is nothing to do. If it was not, reset your password now and tell us on WhatsApp:',
      href,
      textFooter(why),
    ].join('\n'),
  };
}

function welcome(user) {
  const isTech = user?.role === 'technician';
  const why = 'You got this email because you confirmed your DumuWaks account.';
  if (isTech) {
    const href = link('/dashboard');
    const steps = [
      'Add a clear profile photo.',
      'Choose your trades and the area you work in.',
      'Upload your ID so we can verify you.',
      'Set when you are available.',
    ];
    return {
      subject: 'Welcome to DumuWaks: your next steps',
      html: layout({
        preheader: 'Four steps and customers can find you.',
        heading: `Karibu, ${esc(firstName(user))}`,
        bodyHtml:
          p('Your account is confirmed. Joining is free. Four steps and customers can find you:') +
          `<ol style="margin:0 0 12px 20px;padding:0;">${steps.map((s) => `<li style="margin:0 0 6px 0;">${esc(s)}</li>`).join('')}</ol>` +
          button(href, 'Finish my profile'),
        why,
      }),
      text: [
        `Karibu, ${firstName(user)}`,
        '',
        'Your account is confirmed. Joining is free. Four steps and customers can find you:',
        ...steps.map((s, i) => `${i + 1}. ${s}`),
        '',
        `Finish your profile: ${href}`,
        textFooter(why),
      ].join('\n'),
    };
  }
  const href = link('/find-technicians');
  return {
    subject: 'Welcome to DumuWaks',
    html: layout({
      preheader: 'Find a vetted fundi, or book on WhatsApp.',
      heading: `Karibu, ${esc(firstName(user))}`,
      bodyHtml:
        p('Your account is confirmed. When something needs fixing, find a vetted fundi here or send us a WhatsApp and we will book one for you.') +
        button(href, 'Find a fundi'),
      why,
    }),
    text: [
      `Karibu, ${firstName(user)}`,
      '',
      'Your account is confirmed. When something needs fixing, find a vetted fundi here or send us a WhatsApp and we will book one for you.',
      href,
      textFooter(why),
    ].join('\n'),
  };
}

/** A short notice with a details table. `rows` is [[label, value], ...]. */
function notice({ subject, heading, intro, rows = [], cta, why }) {
  const table = rows.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:0 0 12px 0;background:#f8f6f1;">${rows
        .map(([k, v]) => `<tr><td style="padding:6px 10px;color:${MUTED};white-space:nowrap;vertical-align:top;">${esc(k)}</td><td style="padding:6px 10px;">${esc(v)}</td></tr>`)
        .join('')}</table>`
    : '';
  return {
    subject,
    html: layout({
      preheader: intro,
      heading,
      bodyHtml: p(esc(intro)) + table + (cta ? button(cta.href, cta.label) : ''),
      why,
    }),
    text: [intro, '', ...rows.map(([k, v]) => `${k}: ${plain(v)}`), cta ? `\n${cta.label}: ${cta.href}` : '', textFooter(why)].join('\n'),
  };
}

module.exports = { esc, plain, link, p, button, textFooter, layout, verification, passwordReset, staffLink, accountMade, passwordChanged, welcome, notice };
