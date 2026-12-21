const mongoose = require('mongoose');

/**
 * One ID check of one technician: who sent it, who decided, when and why.
 * The row is the record and is kept. The photos are encrypted files on our own
 * disk (services/kyc/idFiles.js), deleted KEEP_DAYS after the decision.
 */
const IdCheckSchema = new mongoose.Schema(
  {
    technician: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending', required: true },
    files: { front: String, back: String, selfie: String }, // names inside KYC_DIR, never a URL
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    decidedAt: Date,
    reason: { type: String, maxlength: 300 }, // the technician reads this
    views: [{ _id: false, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, at: Date }], // first time each person opened it
    filesDeletedAt: Date,
  },
  { timestamps: true }
);

IdCheckSchema.index({ status: 1, createdAt: 1 });
IdCheckSchema.index({ technician: 1 }, { unique: true, partialFilterExpression: { status: 'pending' } });
IdCheckSchema.index({ technician: 1, createdAt: -1 });

IdCheckSchema.statics.KEEP_DAYS = 30; // director, 2026-12-21

module.exports = mongoose.models.IdCheck || mongoose.model('IdCheck', IdCheckSchema);
