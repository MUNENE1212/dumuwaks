const User = require('../models/User');
const brand = require('../config/brand');
const { readPreferencesToken, setMarketingConsent } = require('../services/email/consent');

/**
 * The page behind "Unsubscribe" in campaign email. No login: the signed token
 * in the link is the permission, and it can change this one choice only.
 *
 * GET never writes, because mail scanners open every link. POST writes.
 * The page shows no name or address: a forwarded email must not reveal one.
 */

function page(res, status, { heading, body, form }) {
  res
    .status(status)
    // Not no-referrer (helmet's default): that makes the browser send
    // "Origin: null" with the form, which our CORS check refuses.
    .set('Referrer-Policy', 'same-origin')
    .set('Cache-Control', 'no-store')
    .set('X-Robots-Tag', 'noindex')
    .type('html')
    .send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${heading} - DumuWaks</title>
<style>
  body { margin: 0; background: #14110c; color: #f4f1ea; font: 16px/1.5 Arial, Helvetica, sans-serif; }
  main { max-width: 480px; margin: 0 auto; padding: 40px 20px; }
  h1 { font-size: 24px; line-height: 1.3; margin: 0 0 16px; }
  p { margin: 0 0 16px; }
  a { color: #e8a317; }
  button { display: block; width: 100%; min-height: 48px; margin: 0 0 12px; font: bold 16px Arial, Helvetica, sans-serif; cursor: pointer; border: 1px solid #e8a317; background: transparent; color: #f4f1ea; }
  button.main { background: #e8a317; color: #14110c; }
  button:focus-visible, a:focus-visible { outline: 3px solid #f4f1ea; outline-offset: 2px; }
</style>
</head>
<body><main>
<h1>${heading}</h1>
${body}
${form || ''}
<p><a href="${brand.siteUrl}">Go to dumuwaks.co.ke</a></p>
</main></body>
</html>`);
}

// No action attribute: the form posts back to the same signed URL.
const form = (on) => `<form method="post">
<button ${on ? '' : 'class="main" '}name="choice" value="in">Yes, send me news</button>
<button ${on ? 'class="main" ' : ''}name="choice" value="out">No, do not send me news</button>
</form>`;

const invalid = (res) =>
  page(res, 404, {
    heading: 'This link does not work',
    body: `<p>It may have been cut short. Open the link in the email again, or email <a href="mailto:${brand.supportEmail()}">${brand.supportEmail()}</a> and we will change it for you.</p>`,
  });

const failed = (res, error) => {
  console.error(`[email-preferences] ${error.name}`);
  return page(res, 500, { heading: 'Something went wrong', body: '<p>Your choice was not saved. Please try again.</p>' });
};

const load = async (token) => {
  const id = readPreferencesToken(token);
  return id ? User.findById(id).select('notificationPreferences.email.marketing').lean() : null;
};

exports.show = async (req, res) => {
  try {
    const user = await load(req.params.token);
    if (!user) return invalid(res);
    const on = user.notificationPreferences?.email?.marketing === true;
    return page(res, 200, {
      heading: 'News from DumuWaks by email',
      body: `<p>${on ? 'You are getting news from us by email.' : 'You are not getting news from us by email.'}</p>
<p>We still email you about your own account and bookings, whatever you choose here.</p>`,
      form: form(on),
    });
  } catch (error) {
    return failed(res, error);
  }
};

exports.save = async (req, res) => {
  try {
    const user = await load(req.params.token);
    if (!user) return invalid(res);
    // Only an explicit "in" opts in. Anything else, including a mail app's
    // one-click request, opts out: the safe direction.
    const optIn = req.body?.choice === 'in';
    const oneClick = req.body?.['List-Unsubscribe'] === 'One-Click';
    await setMarketingConsent(user._id, optIn && !oneClick, oneClick ? 'one_click' : 'email_link');
    return page(res, 200, {
      heading: optIn && !oneClick ? 'Thank you. You will get our news' : 'You will not get our news',
      body: '<p>Your choice is saved. You can change it at any time from this page.</p>',
      form: form(optIn && !oneClick),
    });
  } catch (error) {
    return failed(res, error);
  }
};
