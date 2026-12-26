const mongoose = require('mongoose');

/**
 * A note staff keep about a customer or provider ("prefers calls after 5",
 * "sent ID twice, back photo blurred"). Staff only: never sent to the person
 * or shown in public. Append-only, like AdminAudit: a wrong note is corrected
 * by a new one.
 */
const StaffNoteSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, required: true, trim: true, maxlength: 2000 },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

StaffNoteSchema.index({ user: 1, createdAt: -1 });

const refuse = () => {
  throw new Error('StaffNote is append-only');
};
StaffNoteSchema.pre(['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace', 'findOneAndDelete', 'deleteOne', 'deleteMany'], refuse);
StaffNoteSchema.pre('save', function appendOnly() {
  if (!this.isNew) refuse();
});

module.exports = mongoose.models.StaffNote || mongoose.model('StaffNote', StaffNoteSchema);
