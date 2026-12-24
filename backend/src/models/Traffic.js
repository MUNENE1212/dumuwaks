const mongoose = require('mongoose');

/**
 * Site traffic, as daily counts only. No cookie, no IP address, no account.
 *
 * TrafficCount  one row per day + kind + key, e.g.
 *               (2026-12-25, page, /services) n=41
 *               kinds: total (key views|visitors|wa), page, source, device, wa
 * TrafficVisitor a one-way hash of (day secret, IP, browser) that lets a
 *               visitor be counted once a day. The day secret is derived from
 *               JWT_SECRET and the date, so yesterday's hashes cannot be
 *               linked to today's. Deleted after two days.
 */
const TrafficCountSchema = new mongoose.Schema(
  {
    day: { type: String, required: true }, // YYYY-MM-DD, Kenyan time
    kind: { type: String, enum: ['total', 'page', 'source', 'device', 'wa'], required: true },
    key: { type: String, required: true, maxlength: 80 },
    n: { type: Number, default: 0 },
  },
  { versionKey: false }
);
TrafficCountSchema.index({ day: 1, kind: 1, key: 1 }, { unique: true });

const TrafficVisitorSchema = new mongoose.Schema(
  {
    _id: String,
    at: { type: Date, default: Date.now },
  },
  { versionKey: false }
);
TrafficVisitorSchema.index({ at: 1 }, { expireAfterSeconds: 2 * 24 * 60 * 60 });

module.exports = {
  TrafficCount: mongoose.models.TrafficCount || mongoose.model('TrafficCount', TrafficCountSchema),
  TrafficVisitor: mongoose.models.TrafficVisitor || mongoose.model('TrafficVisitor', TrafficVisitorSchema),
};
