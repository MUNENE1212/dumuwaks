const mongoose = require('mongoose');

/**
 * One row per person per campaign. The row is written (claimed) BEFORE the
 * send, and the unique index makes the claim, so two runs can never mail the
 * same person twice.
 *
 *   claimed  the send started and has not reported back. If a run is killed
 *            here we do not know whether the mail left, so it is never resent.
 *   sent     the mail server took it.
 *   refused  the mail server said no, or we never reached it: nothing was
 *            delivered. --retry-refused may try these again.
 *   unknown  the connection broke part-way. It may have arrived: never resent.
 *
 * No address is stored here. Kept without a TTL: it is the record that stops
 * a second send.
 */
const CampaignSendSchema = new mongoose.Schema({
  campaign: { type: String, required: true },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  version: { type: String, required: true },
  status: { type: String, enum: ['claimed', 'sent', 'refused', 'unknown'], default: 'claimed', required: true },
  failure: String,
  messageId: String,
  claimedAt: { type: Date, required: true },
  finishedAt: Date,
});

CampaignSendSchema.index({ campaign: 1, user: 1 }, { unique: true });

/** One document that paces every run together: at most N a day, one every 20 s. */
const CampaignPaceSchema = new mongoose.Schema({
  _id: String,
  day: String,
  count: { type: Number, default: 0 },
  nextAt: { type: Date, default: () => new Date(0) },
});

module.exports = {
  CampaignSend: mongoose.model('CampaignSend', CampaignSendSchema),
  CampaignPace: mongoose.model('CampaignPace', CampaignPaceSchema),
};
