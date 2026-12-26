const mongoose = require('mongoose');

/**
 * One email the platform tried to send. Staff search it to answer "did my
 * link arrive?" and resend from it. No bodies, no links, no tokens are stored:
 * only what was sent, to whom, and whether the mail server took it.
 *
 * Kept for 180 days (TTL index), then Mongo deletes it.
 */
const KINDS = [
  'verification',
  'password_reset',
  'password_changed',
  'welcome',
  'booking_confirmation',
  'new_job',
  'payment_receipt',
  'desk_reply',
  'direct',
  'staff_link',
  'account_made',
  'campaign_service',
  'campaign_marketing',
  'test',
  'other',
];

const EmailLogSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: KINDS, default: 'other', index: true },
    to: { type: String, required: true, lowercase: true, trim: true, index: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true },
    campaign: { type: String },
    subject: { type: String, maxlength: 300 },
    status: { type: String, enum: ['sent', 'failed'], required: true, index: true },
    // On failure: the class (auth_failed, unreachable, unconfigured, error) and the SMTP/Node code.
    failure: { type: String },
    errorCode: { type: String },
    messageId: { type: String },
    // A staff member who triggered it (resend, test, desk reply); absent for automatic mail.
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

EmailLogSchema.index({ createdAt: -1 });
EmailLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 24 * 60 * 60, name: 'ttl_180d' });

EmailLogSchema.statics.KINDS = KINDS;

module.exports = mongoose.model('EmailLog', EmailLogSchema);
