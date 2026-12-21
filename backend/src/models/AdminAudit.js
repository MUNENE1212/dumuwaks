const mongoose = require('mongoose');

/**
 * Who did what to whom, as staff. Append-only: nothing in the app updates or
 * deletes a row, and the hooks below refuse if something tries. No passwords,
 * codes, links or addresses are stored. Kept without an expiry.
 *
 * MailAdminAudit (mailbox changes) is separate for now; the shapes match so
 * the two can be merged.
 */
const AdminAuditSchema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, // absent = run on the server
    action: { type: String, required: true, maxlength: 60 }, // e.g. staff.handover
    target: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    result: { type: String, enum: ['ok', 'refused', 'failed'], default: 'ok', required: true },
    code: { type: String, maxlength: 40 },
    detail: { type: mongoose.Schema.Types.Mixed }, // small facts: { from: 'support', to: 'admin' }
    reason: { type: String, maxlength: 500 },
    ip: { type: String, maxlength: 64 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

AdminAuditSchema.index({ createdAt: -1 });
AdminAuditSchema.index({ target: 1, createdAt: -1 });

const refuse = () => {
  throw new Error('AdminAudit is append-only');
};
AdminAuditSchema.pre(['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace', 'findOneAndDelete', 'deleteOne', 'deleteMany'], refuse);
AdminAuditSchema.pre('save', function appendOnly() {
  if (!this.isNew) refuse();
});

module.exports = mongoose.models.AdminAudit || mongoose.model('AdminAudit', AdminAuditSchema);
