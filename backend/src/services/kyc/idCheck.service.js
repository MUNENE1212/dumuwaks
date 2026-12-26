const jwt = require('jsonwebtoken');
const IdCheck = require('../../models/IdCheck');
const User = require('../../models/User');
const files = require('./idFiles');
const { setVerified } = require('../verification.service');

const LINK_SECONDS = 5 * 60;

class IdCheckError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** buffers: { front, back, selfie } */
async function submit(user, buffers) {
  if (!files.isOpen()) throw new IdCheckError(503, 'NOT_OPEN', 'ID checks are not open yet. Please try again later.');
  if (user.kyc?.verified) throw new IdCheckError(409, 'ALREADY_CHECKED', 'Your ID is already checked.');
  for (const side of files.SIDES) {
    if (!buffers[side]) throw new IdCheckError(400, 'MISSING', 'Send all three photos: the front, the back and a selfie.');
    if (!files.kindOf(buffers[side])) throw new IdCheckError(400, 'NOT_A_PHOTO', 'One of those is not a photo we can open. Take it again.');
  }
  const waiting = () => new IdCheckError(409, 'WAITING', 'We already have your photos and will look at them soon.');
  if (await IdCheck.exists({ technician: user._id, status: 'pending' })) throw waiting();
  const saved = {};
  try {
    for (const side of files.SIDES) saved[side] = await files.save(buffers[side]);
    return await IdCheck.create({ technician: user._id, files: saved });
  } catch (e) {
    await Promise.all(Object.values(saved).map((n) => files.remove(n).catch(() => null)));
    if (e.code === 11000) throw waiting();
    throw e;
  }
}

/** Where one technician stands: none | pending | approved | rejected */
async function stateOf(user) {
  if (user.kyc?.verified) return { state: 'approved' };
  const last = await IdCheck.findOne({ technician: user._id }).sort({ createdAt: -1 }).lean();
  if (!last || last.status === 'approved') return { state: 'none' }; // approved, then removed by an admin
  return { state: last.status, sentAt: last.createdAt, ...(last.status === 'rejected' && { reason: last.reason }) };
}

/** A link to one photo, for one staff member, for five minutes. It also needs their login. */
const linkFor = (check, side, staffId) =>
  `/kyc/${check._id}/file/${side}?t=${jwt.sign({ c: String(check._id), f: side, s: String(staffId), use: 'id-photo' }, process.env.JWT_SECRET, { expiresIn: LINK_SECONDS })}`;

async function list(status, staffId) {
  const q = status === 'pending' ? IdCheck.find({ status: 'pending' }).sort({ createdAt: 1 }) : IdCheck.find({ status: { $ne: 'pending' } }).sort({ decidedAt: -1 });
  const rows = await q.limit(50).populate('technician', 'firstName lastName phoneNumber skills location.city location.address createdAt').populate('decidedBy', 'firstName lastName').lean();
  return rows.filter((r) => r.technician).map((r) => ({
    _id: r._id,
    status: r.status,
    sentAt: r.createdAt,
    decidedAt: r.decidedAt,
    reason: r.reason,
    decidedBy: r.decidedBy ? [r.decidedBy.firstName, r.decidedBy.lastName].join(' ') : null,
    technician: {
      _id: r.technician._id,
      name: `${r.technician.firstName} ${r.technician.lastName}`,
      phoneNumber: r.technician.phoneNumber,
      work: (r.technician.skills || []).map((s) => s.name),
      area: r.technician.location?.city || r.technician.location?.address || null,
    },
    photos: r.filesDeletedAt ? null : Object.fromEntries(files.SIDES.map((s) => [s, linkFor(r, s, staffId)])),
  }));
}

async function open(id, side, token, staffId) {
  const bad = new IdCheckError(403, 'LINK_EXPIRED', 'That link has expired. Reload the page.');
  let t;
  try {
    t = jwt.verify(String(token || ''), process.env.JWT_SECRET);
  } catch (_) {
    throw bad;
  }
  if (t.use !== 'id-photo' || t.c !== String(id) || t.f !== side || t.s !== String(staffId)) throw bad;
  const check = await IdCheck.findById(id).lean();
  if (!check || check.filesDeletedAt || !check.files?.[side]) throw new IdCheckError(404, 'GONE', 'That photo has been deleted.');
  await IdCheck.updateOne({ _id: id, 'views.by': { $ne: staffId } }, { $push: { views: { by: staffId, at: new Date() } } });
  const buffer = await files.read(check.files[side]);
  return { buffer, type: files.kindOf(buffer) };
}

async function decide(id, { approve, reason }, staffId) {
  if (!approve && !reason) throw new IdCheckError(400, 'REASON', 'Say why, so they know what to fix.');
  const check = await IdCheck.findOneAndUpdate(
    { _id: id, status: 'pending' },
    { $set: { status: approve ? 'approved' : 'rejected', decidedBy: staffId, decidedAt: new Date(), ...(reason && { reason }) } },
    { returnDocument: 'after' }
  );
  if (!check) throw new IdCheckError(409, 'DECIDED', 'Someone has already decided this one.');
  if (approve) {
    try {
      await setVerified(check.technician, { verified: true, adminId: staffId });
    } catch (e) {
      await IdCheck.updateOne({ _id: id }, { $set: { status: 'pending' }, $unset: { decidedBy: 1, decidedAt: 1, reason: 1 } });
      throw e;
    }
    return check;
  }
  try {
    await require('../notification.service').createNotification(check.technician, {
      type: 'system_update',
      category: 'system',
      title: 'Please send your ID photos again',
      body: `${reason} Open your dashboard to send them again.`,
    });
  } catch (_) {
    /* it also shows on their dashboard */
  }
  return check;
}

/**
 * Delete photos KEEP_DAYS after the decision, and at once when the account is
 * closed. The record of who decided, when and why stays.
 */
async function purge(now = new Date()) {
  const cutoff = new Date(now.getTime() - IdCheck.KEEP_DAYS * 24 * 60 * 60 * 1000);
  const rows = await IdCheck.find({ filesDeletedAt: null }).select('technician files decidedAt').lean();
  const alive = new Set((await User.find({ _id: { $in: rows.map((r) => r.technician) }, deletedAt: null }).select('_id').lean()).map((u) => String(u._id)));
  let deleted = 0;
  for (const r of rows) {
    if (alive.has(String(r.technician)) && !(r.decidedAt && r.decidedAt <= cutoff)) continue;
    for (const side of files.SIDES) await files.remove(r.files?.[side]);
    await IdCheck.updateOne({ _id: r._id }, { $set: { filesDeletedAt: now }, $unset: { files: 1 } });
    deleted += 1;
  }
  return deleted;
}

module.exports = { submit, stateOf, list, open, decide, purge, IdCheckError };
