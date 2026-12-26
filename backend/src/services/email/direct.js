const User = require('../../models/User');
const outreach = require('./outreach');
const templates = require('./templates');

/**
 * One email from a member of staff to one person, about their account or work.
 * Used by the admin outreach page and the people desk. Replies go to support@.
 * Throws { status, message } for a person who cannot be written to; a mail
 * server refusal keeps its mailState (email.service).
 */
class DirectEmailRefused extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function sendDirect({ userId, subject, message, by }) {
  const user = await User.findById(userId).select('firstName email role status deletedAt').lean();
  if (!user || user.deletedAt) throw new DirectEmailRefused(404, 'No such person.');
  if (!user.email) throw new DirectEmailRefused(400, 'This person has no email address.');
  const paras = outreach.paragraphs(message);
  const why = 'A member of the DumuWaks team wrote this to you about your account. Reply to this email to answer.';
  const msg = {
    subject,
    html: templates.layout({
      preheader: paras[0].slice(0, 120),
      heading: subject,
      bodyHtml: paras.map((p) => templates.p(templates.esc(p))).join('\n'),
      why,
    }),
    text: [...paras.flatMap((p) => [p, '']), templates.textFooter(why)].join('\n'),
  };
  const replyTo = require('../../config/brand').supportEmail();
  await require('../email.service').sendEmail({ to: user.email, replyTo, ...msg, meta: { kind: 'direct', user: user._id, by } });
  return user;
}

module.exports = { sendDirect, DirectEmailRefused };
