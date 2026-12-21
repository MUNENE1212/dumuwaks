const mongoose = require('mongoose');

/**
 * A customer or technician reporting someone. The person reported never
 * learns who reported them. docs/REPORTS.md.
 */
const CATEGORIES = ['fraud', 'unsafe_work', 'harassment', 'impersonation', 'quality', 'other'];
const STATUSES = ['open', 'reviewing', 'actioned', 'dismissed'];
const OPEN = ['open', 'reviewing'];

const ReportSchema = new mongoose.Schema(
  {
    reporter: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    targetUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking' },
    conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation' },
    category: { type: String, enum: CATEGORIES, required: true },
    description: { type: String, required: true, trim: true, minlength: 20, maxlength: 2000 },
    evidenceUrls: { type: [String], validate: [(v) => v.length <= 5, 'At most 5 photos'], default: [] },
    status: { type: String, enum: STATUSES, default: 'open', required: true },
    // Set only while open or reviewing: the unique index below allows one open report per reporter, person and kind
    openKey: { type: String },
    resolutionNote: { type: String, trim: true, maxlength: 1000 }, // staff only
    enforcement: { type: String, enum: ['none', 'suspended', 'banned'], default: 'none' },
    handledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    closedAt: Date,
  },
  { timestamps: true }
);

ReportSchema.index({ openKey: 1 }, { unique: true, partialFilterExpression: { openKey: { $exists: true } } });
ReportSchema.index({ status: 1, createdAt: 1 });
ReportSchema.index({ reporter: 1, createdAt: -1 });
ReportSchema.index({ targetUser: 1, createdAt: -1 });

ReportSchema.statics.CATEGORIES = CATEGORIES;
ReportSchema.statics.STATUSES = STATUSES;
ReportSchema.statics.OPEN = OPEN;
ReportSchema.statics.keyOf = (reporter, target, category) => `${reporter}:${target}:${category}`;

module.exports = mongoose.models.Report || mongoose.model('Report', ReportSchema);
