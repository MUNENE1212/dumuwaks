const fs = require('fs');
const User = require('../../models/User');
const SupportTicket = require('../../models/SupportTicket');
const AdminAudit = require('../../models/AdminAudit');
const mailctl = require('./mailctl');
const { spawnSudo } = require('./sudoRun');
const logger = require('../../utils/logger');

/**
 * The staff inbox: the @dumuwaks.co.ke mailboxes, read and answered inside
 * the dashboard on the person's own login. Mail stays on our mail server; the
 * root helper /usr/local/sbin/dw-mailbox (scripts/mail/) reads and sends it.
 *
 * Who opens what (the helper only keeps it inside the domain):
 *   admin    every mailbox here
 *   support  support@, and their own mailbox when their login is @dumuwaks.co.ke
 *
 * Audit: sends, moves and tickets go to AdminAudit with the mailbox and
 * counts, never addresses or text.
 */

const DOMAIN = 'dumuwaks.co.ke';
const HELPER = process.env.MAILBOX_BIN || '/usr/local/sbin/dw-mailbox';
const TIMEOUT_MS = 60 * 1000;
const SHARED = { support: ['support'], admin: ['support', 'admin'] };
const FOLDERS = ['INBOX', 'Sent', 'Drafts', 'Junk', 'Trash', 'Archives'];
const MOVE_TO = ['INBOX', 'Archives', 'Junk', 'Trash'];
const FLAGS = ['seen', 'unseen', 'flagged', 'unflagged'];
const LOCAL_RE = /^[a-z0-9](?:[a-z0-9_-]|\.(?!\.)){0,62}[a-z0-9]$|^[a-z0-9]$/;

class InboxError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const BAD_REQUEST = new Set(['BAD_NAME', 'BAD_FOLDER', 'BAD_UID', 'BAD_PAGE', 'BAD_FLAG', 'BAD_PART', 'BAD_MESSAGE', 'BAD_ADDRESS', 'TOO_MANY', 'USAGE', 'NO_ACTOR', 'NOT_FROM_HERE']);
const NOT_FOUND = new Set(['NO_MAILBOX', 'NO_MESSAGE', 'NO_PART']);
const statusFor = (code) => (BAD_REQUEST.has(code) ? 400 : NOT_FOUND.has(code) ? 404 : code === 'TOO_BIG' ? 413 : 409);

let runner = (argv, stdin) => spawnSudo(HELPER, argv, stdin, TIMEOUT_MS);
const realRunner = runner;
const installed = () => fs.existsSync(HELPER);

async function call(verb, args, { actor, stdin } = {}) {
  if (runner === realRunner && !installed()) {
    throw new InboxError('NOT_INSTALLED', 'The inbox is not installed on the mail server yet.', 503);
  }
  const argv = [verb, ...args.map(String)];
  if (actor) argv.push('--actor', String(actor));
  let res;
  try {
    res = await runner(argv, stdin || '');
  } catch (e) {
    throw new InboxError('UNAVAILABLE', `Could not reach the mail server (${e.code || e.name}).`, 503);
  }
  let parsed = null;
  try {
    parsed = JSON.parse(String(res.stdout).trim().split('\n').pop());
  } catch {
    // sudo refusing prints to stderr only
  }
  if (!parsed) {
    const sudoRefused = /password is required|not allowed|sudoers/i.test(res.stderr || '');
    throw new InboxError(
      sudoRefused ? 'NOT_PERMITTED' : 'BAD_OUTPUT',
      sudoRefused ? 'The server does not let the app open mailboxes yet (sudo rule missing).' : 'The mail server gave no answer.',
      503
    );
  }
  if (res.code === 0 && parsed.ok) return parsed;
  if (res.code === 2) throw new InboxError(parsed.code || 'REFUSED', parsed.message || 'Refused.', statusFor(parsed.code));
  throw new InboxError(parsed.code || 'FAILED', 'The mail server could not do that. Try again.', 502);
}

const ownLocal = (user) => {
  const [local, domain] = String(user.email || '').toLowerCase().split('@');
  return domain === DOMAIN && LOCAL_RE.test(local) ? local : null;
};

/** Mailboxes this staff member may open, in the order to show them. */
async function mailboxesFor(user) {
  const out = new Set(SHARED[user.role] || []);
  if (user.role === 'admin') {
    try {
      const list = await mailctl.run('list');
      (list.mailboxes || []).forEach((m) => {
        const local = String(m.address || m.local || m).split('@')[0];
        if (LOCAL_RE.test(local)) out.add(local);
      });
    } catch (e) {
      logger.warn(`inbox: mailbox list unavailable (${e.code})`);
    }
  }
  const own = ownLocal(user);
  if (own) out.add(own);
  return [...out];
}

async function allowed(user, local) {
  if (typeof local !== 'string' || !LOCAL_RE.test(local) || !(await mailboxesFor(user)).includes(local)) {
    throw new InboxError('NOT_YOURS', 'You cannot open that mailbox.', 403);
  }
  return local;
}

const folder = (f) => {
  if (!FOLDERS.includes(f)) throw new InboxError('BAD_FOLDER', 'No such folder.', 400);
  return f;
};
const uid = (n) => {
  if (!/^[1-9][0-9]{0,9}$/.test(String(n))) throw new InboxError('BAD_UID', 'Not a message number.', 400);
  return String(n);
};

const audit = (actor, action, detail, ip, result = 'ok', code) =>
  AdminAudit.create({ actor, action, detail, result, code, ip: String(ip || '').slice(0, 64) }).catch((e) =>
    logger.error(`inbox audit failed: ${e.message}`)
  );

/** Every mailbox the person may open, with folder counts. One that fails shows as unavailable. */
async function overview(user) {
  const locals = await mailboxesFor(user);
  return Promise.all(
    locals.map(async (local) => {
      try {
        const r = await call('folders', [local]);
        return { local, address: `${local}@${DOMAIN}`, folders: r.folders, unseen: (r.folders.find((f) => f.name === 'INBOX') || {}).unseen || 0 };
      } catch (e) {
        return { local, address: `${local}@${DOMAIN}`, folders: [], unseen: 0, problem: e.message };
      }
    })
  );
}

/** Unread in INBOX across the person's mailboxes, for the badge. */
async function unread(user) {
  const boxes = await overview(user);
  return boxes.reduce((n, b) => n + (b.unseen || 0), 0);
}

async function list(user, local, f, page = 1) {
  await allowed(user, local);
  const p = Math.min(Math.max(parseInt(page, 10) || 1, 1), 99999);
  return call('list', [local, folder(f), p]);
}

/** Who wrote: their account here, if their address has one. */
async function personFor(address) {
  if (!address) return null;
  const u = await User.findOne({ email: { $eq: String(address).toLowerCase() }, deletedAt: null })
    .select('firstName lastName role status')
    .lean();
  if (!u || ['support', 'admin', 'employee'].includes(u.role)) return u ? { _id: u._id, name: `${u.firstName} ${u.lastName}`.trim(), role: u.role, staff: true } : null;
  return { _id: u._id, name: `${u.firstName} ${u.lastName}`.trim(), role: u.role, status: u.status };
}

/** Opening a message in the dashboard marks it read, as a mail app does. */
async function read(user, local, f, n) {
  await allowed(user, local);
  const msg = await call('read', [local, folder(f), uid(n)]);
  if (!msg.seen) {
    await call('flag', [local, f, n, 'seen'], { actor: user._id }).catch(() => null);
    msg.seen = true;
  }
  msg.person = f === 'Sent' ? null : await personFor(msg.from?.email);
  return msg;
}

async function attachment(user, local, f, n, part) {
  await allowed(user, local);
  if (!/^[0-9]{1,3}$/.test(String(part))) throw new InboxError('BAD_PART', 'Not an attachment number.', 400);
  const a = await call('attachment', [local, folder(f), uid(n), part]);
  return { name: a.name, type: a.type, data: Buffer.from(a.data, 'base64') };
}

async function flag(user, local, f, n, which) {
  await allowed(user, local);
  if (!FLAGS.includes(which)) throw new InboxError('BAD_FLAG', 'No such flag.', 400);
  return call('flag', [local, folder(f), uid(n), which], { actor: user._id });
}

async function move(user, local, f, n, to, ip) {
  await allowed(user, local);
  if (!MOVE_TO.includes(to)) throw new InboxError('BAD_FOLDER', 'You can move mail to Inbox, Archive, Junk or Trash.', 400);
  const r = await call('move', [local, folder(f), uid(n), to], { actor: user._id });
  audit(user._id, 'inbox.move', { mailbox: local, from: f, to }, ip);
  return r;
}

/** "Sue at DumuWaks" on shared mailboxes; their own mailbox carries their name. */
const fromName = (user, local) => {
  const first = String(user.firstName || '').replace(/[<>"@,;:\\\r\n]/g, '').trim().slice(0, 30);
  if (!first) return undefined;
  return local === ownLocal(user) ? `${first} ${String(user.lastName || '').replace(/[<>"@,;:\\\r\n]/g, '').trim()}`.trim().slice(0, 60) : `${first} at DumuWaks`;
};

async function send(user, local, input, ip) {
  await allowed(user, local);
  const req = {
    to: input.to,
    cc: input.cc?.length ? input.cc : undefined,
    subject: input.subject,
    text: input.text,
    fromName: fromName(user, local),
    inReplyTo: input.inReplyTo || undefined,
    references: input.references?.length ? input.references : undefined,
    replyTo: input.replyTo && FOLDERS.includes(input.replyTo.folder) && Number.isInteger(input.replyTo.uid) ? input.replyTo : undefined,
  };
  try {
    const r = await call('send', [local], { actor: user._id, stdin: JSON.stringify(req) });
    audit(user._id, 'inbox.send', { mailbox: local, recipients: r.to.length + r.cc.length, reply: Boolean(req.inReplyTo) }, ip);
    return r;
  } catch (e) {
    audit(user._id, 'inbox.send', { mailbox: local }, ip, e.status === 400 || e.status === 409 ? 'refused' : 'failed', e.code);
    throw e;
  }
}

const TICKET_TEXT = 5000;

/** A support ticket from an email, once per message (the Message-ID). */
async function makeTicket(user, local, f, n, ip) {
  await allowed(user, local);
  const msg = await call('read', [local, folder(f), uid(n)]);
  const key = `email:${msg.messageId || `${local}/${f}/${n}`}`.slice(0, 100);
  const existing = await SupportTicket.findOne({ idempotencyKey: key }).select('ticketNumber').lean();
  if (existing) return { ticket: existing, existed: true };
  const fromAddress = msg.replyTo?.[0]?.email || msg.from?.email;
  const person = await personFor(fromAddress);
  const customer = person && !person.staff ? person._id : undefined;
  const ticket = await SupportTicket.create({
    customer,
    contactEmail: fromAddress ? String(fromAddress).toLowerCase().slice(0, 254) : undefined,
    subject: String(msg.subject || 'Email').slice(0, 200),
    description: `${String(msg.text || '').slice(0, TICKET_TEXT)}${msg.text && msg.text.length > TICKET_TEXT ? '\n…' : ''}` || '(no text)',
    category: 'general',
    source: 'email',
    idempotencyKey: key,
  });
  audit(user._id, 'inbox.ticket', { mailbox: local, ticket: ticket.ticketNumber }, ip);
  return { ticket: { _id: ticket._id, ticketNumber: ticket.ticketNumber }, existed: false };
}

module.exports = {
  overview,
  unread,
  list,
  read,
  attachment,
  flag,
  move,
  send,
  makeTicket,
  mailboxesFor,
  InboxError,
  FOLDERS,
  MOVE_TO,
  installed,
  /** Tests only. */
  _setRunner: (fn) => {
    runner = fn || realRunner;
  },
};
