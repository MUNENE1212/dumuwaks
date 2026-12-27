const zai = require('./zai');
const voice = require('../../config/brandVoice');

/**
 * Writing help for staff email: draft from a purpose, or improve, shorten,
 * correct or translate what they wrote, in the DumuWaks voice.
 *
 * Privacy: email addresses and phone numbers are swapped for [email1],
 * [phone1] … before anything leaves the server and put back in the answer.
 * The quoted message under a reply stays here unless staff ask for a draft
 * that answers it. Staff always read and send; nothing here sends mail.
 *
 * Checks: anything the answer adds that the staff member did not give (an
 * amount, a link, a promise such as "verified" or "refund") is listed for
 * them to confirm, and a lost placeholder is named.
 */

const ACTIONS = ['draft', 'improve', 'shorten', 'grammar', 'swahili'];
const AUDIENCES = ['customer', 'provider', 'staff', 'other'];

const ASK = {
  draft: 'Write a new email that achieves the purpose below, from the notes given.',
  improve: 'Rewrite the email below in the DumuWaks voice and order. Keep every fact and its meaning; change nothing that is true.',
  shorten: 'Make the email below shorter and clearer: half the length or less, same facts, same next step.',
  grammar: 'Correct only grammar, spelling and punctuation in the email below. Keep the wording, order and tone otherwise exactly as written.',
  swahili: 'Translate the email below into clear, standard Kiswahili, keeping the same order, facts and tone. Translate the subject too.',
};

// ---- privacy: swap contact details for tokens, then back ----

// Both patterns are single character classes, so no input can make them slow;
// the finer checks happen in plain code on each piece they find.
const WORD = /[^\s<>()[\]"',;:]+/g; // a run without spaces or brackets
// +254 7xx…, 07xx…, 01xx…: a digit, then digits, spaces and dashes
const NUMBERISH = /\+?\d[\d -]*/g;
const LOCAL = /^[A-Za-z0-9._%+-]+$/;
const DOMAIN = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

function isEmail(w) {
  const at = w.indexOf('@');
  if (at < 1 || at !== w.lastIndexOf('@') || w.length > 254) return false;
  const local = w.slice(0, at);
  const domain = w.slice(at + 1);
  if (local.length > 64 || !LOCAL.test(local) || !DOMAIN.test(domain)) return false;
  return /^[A-Za-z]{2,}$/.test(domain.slice(domain.lastIndexOf('.') + 1));
}

/** Split off trailing characters in `chars`, without a regular expression. */
function trimEnd(w, chars) {
  let i = w.length;
  while (i > 0 && chars.includes(w[i - 1])) i--;
  return [w.slice(0, i), w.slice(i)];
}

function redact(texts) {
  const back = new Map();
  const seen = new Map();
  let e = 0;
  let p = 0;
  const token = (kind, value) => {
    const key = `${kind}:${value}`;
    if (!seen.has(key)) {
      const t = kind === 'email' ? `[email${++e}]` : `[phone${++p}]`;
      seen.set(key, t);
      back.set(t, value);
    }
    return seen.get(key);
  };
  const emails = (t) =>
    t.replace(WORD, (w) => {
      const [core, tail] = trimEnd(w, '.!?');
      return isEmail(core) ? token('email', core) + tail : w;
    });
  const phones = (t) =>
    t.replace(NUMBERISH, (m) => {
      const [core, tail] = trimEnd(m, ' -');
      const digits = core.replace(/\D/g, '').length;
      // Amounts, years, dates and ID numbers are shorter or longer: they stay
      return digits >= 9 && digits <= 13 ? token('phone', core) + tail : m;
    });
  const out = texts.map((t) => (t ? phones(emails(String(t))) : t));
  return { out, restore: (s) => String(s).replace(/\[(?:email|phone)\d+\]/g, (tok) => back.get(tok) || tok) };
}

// The quote our Compose adds under a reply: "\n\n\nOn <date>, <who> wrote:\n> …"
function splitQuote(text) {
  const m = /\n{2,}On [^\n]{1,200} wrote:\n(?:>.*(?:\n|$))+\s*$/.exec(text || '');
  if (!m) return { mine: text || '', quoted: '' };
  return { mine: text.slice(0, m.index), quoted: text.slice(m.index) };
}

// ---- reading the answer ----

function parse(answer) {
  const s = String(answer).replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const j = JSON.parse(s.slice(start, end + 1));
      if (typeof j.body === 'string' && j.body.trim()) return { subject: typeof j.subject === 'string' ? j.subject.trim() : '', body: j.body.trim() };
    } catch {
      /* fall through: treat the whole answer as the body */
    }
  }
  return { subject: '', body: s.trim() };
}

const MONEY = /\b(?:KSh|Ksh|KES|Kshs?)\.?\s?[\d,]+(?:\.\d+)?|\b\d{1,3}(?:,\d{3})+(?:\.\d+)?\b|\b\d+(?:\.\d+)?\s?%/gi;
const LINK = /\bhttps?:\/\/[^\s)>\]]+|\bwww\.[^\s)>\]]+/gi;
const PROMISES = ['verified', 'vetted', 'guarantee', 'guaranteed', 'escrow', 'refund', 'compensation', 'insured', 'certified', 'free of charge', 'thibitishwa', 'dhamana', 'rejesha'];
const PLACEHOLDER = /\{[^{}\n]{1,40}\}|\[(?:email|phone)\d+\]/g;
const GAP = /\[(?!(?:email|phone)\d+\])[a-z][a-z ]{1,30}\]/gi;

function checks(given, out) {
  const g = given.toLowerCase();
  const o = out.toLowerCase();
  const notes = [];
  const added = (re) => [...new Set((out.match(re) || []).filter((x) => !g.includes(x.toLowerCase())))];
  added(MONEY).forEach((x) => notes.push(`Check "${x}": it was not in what you gave.`));
  added(LINK).forEach((x) => notes.push(`Check the link ${x}: it was not in what you gave.`));
  PROMISES.filter((w) => new RegExp(`\\b${w}\\b`).test(o) && !g.includes(w)).forEach((w) =>
    notes.push(`It says "${w}". Keep it only if that is true for this person.`)
  );
  [...new Set(given.match(PLACEHOLDER) || [])].filter((x) => !out.includes(x)).forEach((x) => notes.push(`The placeholder ${x} was lost. Put it back.`));
  [...new Set(out.match(GAP) || [])].forEach((x) => notes.push(`Fill in ${x}.`));
  return notes;
}

// ---- the request ----

/**
 * @param {object} req
 * @param {string} req.action    one of ACTIONS
 * @param {string} [req.purpose] what the email is for (draft)
 * @param {string} [req.notes]   facts to include (draft)
 * @param {string} [req.subject]
 * @param {string} [req.text]    the email so far (improve, shorten, grammar, swahili), or the message being answered
 * @param {string} [req.tone]    official | warm | firm | apology
 * @param {string} [req.audience]
 * @param {string} [req.recipientName] first name
 * @param {string} [req.providerTitle] what the provider is called
 * @param {string} senderName    the staff member's first name
 */
async function write(req, senderName) {
  const action = ACTIONS.includes(req.action) ? req.action : 'improve';
  const { mine, quoted } = splitQuote(req.text || '');
  if (action !== 'draft' && !mine.trim()) {
    throw new zai.AiError('Write something first, then ask for help with it.', 400, 'EMPTY');
  }
  if (action === 'draft' && !String(req.purpose || '').trim()) {
    throw new zai.AiError('Say what the email is for.', 400, 'EMPTY');
  }

  // A draft that answers an email may read it; other actions leave the quote here
  const context = action === 'draft' && quoted ? quoted.replace(/^\s*On [^\n]* wrote:\n/, '').replace(/^> ?/gm, '') : '';
  const { out, restore } = redact([req.purpose, req.notes, req.subject, mine, context]);
  const [purpose, notes, subject, text, answered] = out;

  const lines = [ASK[action]];
  if (req.audience && AUDIENCES.includes(req.audience)) lines.push(`Reader: a ${req.audience}${req.audience === 'provider' && req.providerTitle ? ` (they call themselves "${req.providerTitle}")` : ''}.`);
  if (req.recipientName) lines.push(`Reader's first name: ${String(req.recipientName).slice(0, 40)}.`);
  lines.push(`Sender's first name: ${String(senderName || 'The DumuWaks team').slice(0, 40)}.`);
  if (purpose) lines.push(`Purpose: ${purpose}`);
  if (notes) lines.push(`Notes (the only facts you may use):\n${notes}`);
  if (answered) lines.push(`The email we are answering:\n"""\n${answered}\n"""`);
  if (subject) lines.push(`Subject so far: ${subject}`);
  if (text && action !== 'draft') lines.push(`The email:\n"""\n${text}\n"""`);
  else if (text) lines.push(`What the staff member has written so far:\n"""\n${text}\n"""`);
  lines.push('Answer with JSON only: {"subject": "...", "body": "..."}. The body is plain text with blank lines between paragraphs. No markdown.');

  const system = voice.guide(action === 'grammar' ? undefined : req.tone);
  const { text: answer, model } = await zai.complete({
    system,
    user: lines.join('\n\n'),
    temperature: action === 'grammar' ? 0.1 : 0.4,
  });

  const got = parse(answer);
  const result = {
    subject: restore(got.subject || req.subject || ''),
    body: restore(got.body) + quoted,
  };
  // Checks run on the tokenised text, so a restored address is never "new"
  const notesFor = checks([purpose, notes, subject, text, answered].filter(Boolean).join('\n'), `${got.subject}\n${got.body}`);
  return { ...result, checks: action === 'swahili' ? notesFor.filter((n) => !n.startsWith('It says')) : notesFor, model };
}

module.exports = { write, ACTIONS, AUDIENCES, _internals: { redact, splitQuote, parse, checks } };
