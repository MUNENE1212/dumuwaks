const mongoose = require('mongoose');

/**
 * A message an admin writes in the dashboard and sends to a group of people,
 * by email, WhatsApp or SMS (`channel`).
 *
 * WhatsApp goes out on the 0799 line, through its own campaign engine and
 * rules (services/outreach/lineCampaigns.js); `line` mirrors its progress.
 * SMS goes through the provider in services/sms/provider.js and stays off
 * until one is set up (services/outreach/smsCampaign.js). Both are service
 * messages only. The rest of this note is about email.
 *
 * It is sent by services/email/campaignSender.js, the same code as the
 * built-in campaigns, so it keeps to the same rules: marketing only to people
 * who opted in with a proven address, one mail per person, 40 a day, 20 s
 * apart, 08:00-18:00 Kenyan time. Per-person rows are in CampaignSend under
 * campaign "outreach:<id>"; no address is kept here.
 *
 *   draft     being written; can be edited or deleted
 *   sending   the runner (services/outreachRunner.js) is working through it
 *   paused    stopped by an admin, or by the runner after 3 failures in a row
 *   done      nobody left to send to
 *   cancelled stopped for good; what was sent stays sent
 */
const ROLES = ['customer', 'technician', 'corporate'];
const STATUSES = ['draft', 'sending', 'paused', 'done', 'cancelled'];
const CHANNELS = ['email', 'whatsapp', 'sms'];
const isEmail = function isEmail() {
  return !this.channel || this.channel === 'email';
};

const OutreachSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 80 },
    kind: { type: String, enum: ['service', 'marketing'], required: true },
    channel: { type: String, enum: CHANNELS, default: 'email', index: true },
    audience: {
      roles: { type: [{ type: String, enum: ROLES }], validate: (v) => v.length > 0 },
      emailVerifiedOnly: { type: Boolean, default: false },
      idCheckedOnly: { type: Boolean, default: false }, // technicians whose ID staff checked
      joinedAfter: Date,
      joinedBefore: Date,
      // Providers only: offering any of these kinds of work (category slugs)
      categories: { type: [{ type: String, trim: true, maxlength: 60 }], default: undefined },
      // Town or county, any of these (case does not matter)
      places: { type: [{ type: String, trim: true, maxlength: 60 }], default: undefined },
      // Providers only: still missing any of these steps (services/launch.service.js)
      missing: { type: [{ type: String, enum: ['email', 'work', 'area', 'id', 'payout'] }], default: undefined },
    },
    subject: { type: String, required: isEmail, trim: true, maxlength: 120 },
    heading: { type: String, required: isEmail, trim: true, maxlength: 120 },
    body: { type: String, required: true, maxlength: 5000 }, // plain text; blank lines split paragraphs
    button: {
      label: { type: String, trim: true, maxlength: 40 },
      href: { type: String, trim: true, maxlength: 300 },
    },
    status: { type: String, enum: STATUSES, default: 'draft', index: true },
    stoppedReason: { type: String, maxlength: 80 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    startedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    startedAt: Date,
    finishedAt: Date,
    // WhatsApp: the line's campaign, as it last reported (counts only, no names)
    line: {
      key: String,
      status: String,
      counts: { sent: Number, skipped: Number, failed: Number },
      leftOut: mongoose.Schema.Types.Mixed,
      skipped: mongoose.Schema.Types.Mixed,
      pausedReason: String,
      checkedAt: Date,
    },
  },
  { timestamps: true }
);

OutreachSchema.statics.ROLES = ROLES;
OutreachSchema.statics.STATUSES = STATUSES;
OutreachSchema.statics.CHANNELS = CHANNELS;

module.exports = mongoose.models.Outreach || mongoose.model('Outreach', OutreachSchema);
