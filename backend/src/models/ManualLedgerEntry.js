const mongoose = require('mongoose');

/**
 * Append-only record of money that moved through our own M-Pesa number. Its own
 * series: LedgerEntry must keep matching the IntaSend wallet to the shilling.
 */
const ManualLedgerEntrySchema = new mongoose.Schema({
  booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
  payment: { type: mongoose.Schema.Types.ObjectId, ref: 'ManualPayment', required: true },
  kind: { type: String, enum: ['deposit', 'balance', 'payout', 'refund'], required: true },
  direction: { type: String, enum: ['in', 'out'], required: true },
  amount: { type: Number, required: true, min: 0 },
  code: { type: String, required: true },
  via: { type: String, enum: ['code', 'stk'] }, // in: typed code checked by staff, or an STK prompt Safaricom confirmed
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  idempotencyKey: { type: String, required: true, unique: true },
  at: { type: Date, required: true, index: true },
});

const refuse = () => {
  throw new Error('ManualLedgerEntry is append-only');
};
ManualLedgerEntrySchema.pre(['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace', 'findOneAndDelete', 'deleteOne', 'deleteMany'], refuse);
ManualLedgerEntrySchema.pre('save', function appendOnly() {
  if (!this.isNew) refuse();
});

module.exports = mongoose.models.ManualLedgerEntry || mongoose.model('ManualLedgerEntry', ManualLedgerEntrySchema);
