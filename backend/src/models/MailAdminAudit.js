const mongoose = require('mongoose');

/**
 * Every mailbox or alias change an admin attempts from the site, including
 * refusals and wrong 2FA codes. Never a password. Kept (no expiry): it is
 * small and it is the record of who changed the mail server.
 */
const VERBS = ['add-mailbox', 'set-password', 'disable', 'enable', 'add-alias', 'remove-alias'];

const mailAdminAuditSchema = new mongoose.Schema(
  {
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    verb: { type: String, enum: VERBS, required: true },
    target: { type: String, maxlength: 80 },
    targets: [{ type: String, maxlength: 80 }],
    result: { type: String, enum: ['ok', 'refused', 'failed'], required: true },
    code: { type: String, maxlength: 40 },
    ip: { type: String, maxlength: 64 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

mailAdminAuditSchema.index({ createdAt: -1 });
mailAdminAuditSchema.statics.VERBS = VERBS;

module.exports = mongoose.models.MailAdminAudit || mongoose.model('MailAdminAudit', mailAdminAuditSchema);
