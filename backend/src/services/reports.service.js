/**
 * Misconduct reports: filing, the staff queue, and acting on them.
 * The reported person is never told who reported them: nothing here that
 * the target can reach names the reporter.
 */
const mongoose = require('mongoose');
const Report = require('../models/Report');
const User = require('../models/User');
const Booking = require('../models/Booking');
const Conversation = require('../models/Conversation');
const AdminAudit = require('../models/AdminAudit');
const logger = require('../utils/logger');

const STAFF = ['support', 'admin'];
const LIVE_BOOKINGS = ['pending', 'matching', 'assigned', 'accepted', 'en_route', 'arrived', 'in_progress', 'paused', 'completed', 'verified', 'payment_pending', 'disputed'];
const MOVES = { open: ['reviewing'], reviewing: ['actioned', 'dismissed'] };

class ReportError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const id = (v) => String(v?._id || v || '');
/** A validated id as an ObjectId, so a request value can never become a query object. */
const oid = (v) => new mongoose.Types.ObjectId(String(v));

/** Only photos this person put in their own folder on our own Cloudinary account. */
function evidenceOk(url, reporterId) {
  const cloud = process.env.CLOUDINARY_CLOUD_NAME;
  if (!cloud || typeof url !== 'string' || url.length > 300) return false;
  const esc = cloud.replace(/[^a-z0-9_-]/gi, '');
  const re = new RegExp(`^https://res\\.cloudinary\\.com/${esc}/image/upload/(?:v\\d+/)?reports/${reporterId}/[A-Za-z0-9_-]+\\.(?:jpg|jpeg|png|webp)$`);
  return re.test(url);
}

async function file(reporter, body) {
  const target = String(body.targetUser);
  if (target === id(reporter)) throw new ReportError(400, 'SELF', 'You cannot report yourself.');
  const person = await User.findById(oid(target)).select('_id').lean();
  if (!person) throw new ReportError(404, 'NO_PERSON', 'We could not find that person.');
  const evidenceUrls = [...new Set(body.evidenceUrls || [])];
  if (evidenceUrls.length > 5) throw new ReportError(400, 'TOO_MANY_PHOTOS', 'Add at most 5 photos.');
  if (!evidenceUrls.every((u) => evidenceOk(u, id(reporter)))) throw new ReportError(400, 'BAD_EVIDENCE', 'Add photos with the button in the form, not links.');

  const both = [id(reporter), target];
  if (body.booking) {
    const b = await Booking.findById(oid(body.booking)).select('customer technician').lean();
    const people = [id(b?.customer), id(b?.technician)];
    if (!b || !both.every((p) => people.includes(p))) throw new ReportError(400, 'NOT_YOUR_BOOKING', 'That booking is not between you and this person.');
  }
  if (body.conversation) {
    const c = await Conversation.findById(oid(body.conversation)).select('participants.user').lean();
    const people = (c?.participants || []).map((p) => id(p.user));
    if (!c || !both.every((p) => people.includes(p))) throw new ReportError(400, 'NOT_YOUR_CHAT', 'That conversation is not between you and this person.');
  }

  const openKey = Report.keyOf(id(reporter), target, body.category);
  try {
    const report = await Report.create({
      reporter: reporter._id, targetUser: target, booking: body.booking, conversation: body.conversation,
      category: body.category, description: body.description, evidenceUrls, openKey,
    });
    try {
      require('../config/socket').emitToStaff('report:new', { id: id(report), category: report.category });
    } catch (_) {
      /* no socket server (scripts, tests) */
    }
    return { report, created: true };
  } catch (e) {
    if (e.code !== 11000) throw e;
    const report = await Report.findOne({ openKey });
    if (!report) throw new ReportError(409, 'BUSY', 'Please try again.');
    return { report, created: false };
  }
}

/** What the reporter sees: no staff names, no internal notes. */
const OUTCOME = {
  open: 'We have your report. Our team will look at it.',
  reviewing: 'Our team is looking into it.',
  actioned: 'We looked into it and acted on it. We do not share what we did to another person’s account.',
  dismissed: 'We looked into it and did not find enough to act on. If it happens again, report it again.',
};
async function mine(user) {
  const rows = await Report.find({ reporter: user._id }).sort({ createdAt: -1 }).limit(50)
    .select('targetUser booking category description status createdAt closedAt')
    .populate('targetUser', 'firstName lastName').lean();
  return rows.map((r) => ({
    _id: r._id,
    about: r.targetUser ? `${r.targetUser.firstName} ${r.targetUser.lastName}` : 'Deleted account',
    booking: r.booking, category: r.category, description: r.description, status: r.status,
    outcome: OUTCOME[r.status], createdAt: r.createdAt, closedAt: r.closedAt,
  }));
}

async function list({ status, category, page = 1, limit = 20 }) {
  const q = {};
  // Only values from our own lists reach the query
  const s = Report.STATUSES.find((v) => v === status);
  const c = Report.CATEGORIES.find((v) => v === category);
  if (s) q.status = s;
  if (c) q.category = c;
  const [rows, total] = await Promise.all([
    Report.find(q).sort({ status: 1, createdAt: 1 }).skip((page - 1) * limit).limit(limit)
      .populate('reporter', 'firstName lastName role phoneNumber')
      .populate('targetUser', 'firstName lastName role phoneNumber status')
      .populate('handledBy', 'firstName lastName')
      .populate('booking', 'bookingNumber status').lean(),
    Report.countDocuments(q),
  ]);
  const earlier = await Report.aggregate([
    { $match: { targetUser: { $in: [...new Set(rows.map((r) => r.targetUser?._id).filter(Boolean))] } } },
    { $group: { _id: '$targetUser', n: { $sum: 1 } } },
  ]);
  const count = new Map(earlier.map((e) => [id(e._id), e.n]));
  return { rows: rows.map((r) => ({ ...r, reportsAboutThisPerson: count.get(id(r.targetUser)) || 1 })), total, page, pages: Math.ceil(total / limit) || 1 };
}

/**
 * Move a report on. Closing as actioned may suspend (support or admin) or
 * ban (admin only) the person: report, account and audit row change together
 * or not at all. Their sessions end after the commit.
 */
async function handle(actor, reportId, { status, note, enforce = 'none' }, ip) {
  const report = await Report.findById(oid(reportId));
  if (!report) throw new ReportError(404, 'NOT_FOUND', 'No such report.');
  if (!(MOVES[report.status] || []).includes(status)) {
    throw new ReportError(409, 'BAD_MOVE', report.status === 'open' ? 'Start reviewing it first.' : 'This report is already closed.');
  }
  const closing = status === 'actioned' || status === 'dismissed';
  if (closing && !(note && note.trim().length >= 5)) throw new ReportError(400, 'NOTE', 'Write a note saying what you found.');
  if (enforce !== 'none' && status !== 'actioned') throw new ReportError(400, 'ACTION_ONLY', 'Suspend or ban only when closing as actioned.');
  if (enforce === 'banned' && actor.role !== 'admin') throw new ReportError(403, 'ADMIN_ONLY', 'Only an admin can ban.');
  if ([id(report.reporter), id(report.targetUser)].includes(id(actor))) throw new ReportError(403, 'YOUR_OWN', 'You are part of this report. Ask another staff member.');

  let target;
  if (enforce !== 'none') {
    target = await User.findById(report.targetUser).select('role status');
    if (!target) throw new ReportError(404, 'NO_PERSON', 'That account no longer exists.');
    if (STAFF.includes(target.role)) throw new ReportError(403, 'STAFF', 'Staff accounts are managed on the Staff page, not here.');
  }

  const session = await mongoose.startSession();
  let updated;
  try {
    await session.withTransaction(async () => {
      const set = { status, handledBy: actor._id };
      if (closing) Object.assign(set, { resolutionNote: note.trim(), closedAt: new Date(), enforcement: enforce });
      updated = await Report.findOneAndUpdate(
        { _id: report._id, status: report.status },
        { $set: set, ...(closing && { $unset: { openKey: 1 } }) },
        { returnDocument: 'after', session }
      );
      if (!updated) throw new ReportError(409, 'CHANGED', 'Someone else just changed this report. Reload it.');
      let from;
      if (target) {
        from = target.status;
        const done = await User.updateOne(
          { _id: target._id, role: { $nin: STAFF } },
          { $set: { status: enforce, passwordChangedAt: new Date(), refreshTokens: [] } },
          { session }
        );
        if (!done.matchedCount) throw new ReportError(409, 'CHANGED', 'That account just changed. Reload it.');
      }
      await AdminAudit.create([{
        actor: actor._id, action: `report.${status}`, target: report.targetUser, ip,
        detail: { report: id(report._id), category: report.category, ...(target && { from, to: enforce }) },
        reason: closing ? note.trim().slice(0, 500) : undefined,
      }], { session });
    });
  } finally {
    await session.endSession();
  }

  let openBookings = [];
  if (target) {
    try {
      require('../config/socket').disconnectUser(target._id);
    } catch (_) {
      /* no socket server (scripts, tests) */
    }
    openBookings = await Booking.find({ $or: [{ customer: target._id }, { technician: target._id }], status: { $in: LIVE_BOOKINGS } })
      .select('bookingNumber status scheduledDate').lean();
  }
  if (closing) {
    // Tell the reporter it is closed. Never the target: they must not learn of a report from us this way.
    require('./notification.service').createNotification(report.reporter, {
      type: 'report_closed', category: 'system', title: 'Your report',
      body: OUTCOME[status], deepLink: '/my-reports',
    }).catch((e) => logger.warn(`report ${id(report._id)}: reporter not told (${e.message})`));
  }
  return { report: updated, openBookings };
}

module.exports = { file, mine, list, handle, evidenceOk, ReportError, OUTCOME };
