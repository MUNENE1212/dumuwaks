const mongoose = require('mongoose');

/**
 * Record one send attempt. Never throws and never delays the send: if the
 * database is not connected (tests without a DB, a Mongo blip), the entry is
 * dropped and the email still goes.
 */
const pending = new Set();

async function write(entry) {
  try {
    if (mongoose.connection.readyState !== 1) return null;
    const EmailLog = require('../../models/EmailLog');
    const kind = EmailLog.KINDS.includes(entry.kind) ? entry.kind : 'other';
    return await EmailLog.create({
      kind,
      to: String(entry.to || '').slice(0, 320),
      user: entry.user || undefined,
      campaign: entry.campaign || undefined,
      subject: entry.subject ? String(entry.subject).slice(0, 300) : undefined,
      status: entry.status,
      failure: entry.failure,
      errorCode: entry.errorCode,
      messageId: entry.messageId,
      by: entry.by || undefined,
    });
  } catch (error) {
    console.error(`[mail] could not record the send: ${error.name}`);
    return null;
  }
}

/** Senders do not wait for the log row, but it is tracked, so a script can wait before closing the database. */
function recordEmail(entry) {
  const p = write(entry);
  pending.add(p);
  p.finally(() => pending.delete(p));
  return p;
}

/** Wait for every log row still being written (write() never rejects). */
async function flushEmailLogs() {
  while (pending.size) await Promise.all([...pending]);
}

module.exports = { recordEmail, flushEmailLogs };
