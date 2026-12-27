const mongoose = require('mongoose');

/**
 * One M-Pesa PIN prompt sent to a customer's phone (Daraja STK push) for one
 * due deposit or balance. services/payments/stk.service.js is the only writer.
 *
 *   sending → sent → paid      (Safaricom's status query said paid: the
 *                               ManualPayment is confirmed with the receipt)
 *                  → failed    (cancelled, wrong PIN, no money, no answer:
 *                               nothing moved; the customer may try again)
 *                  → review    (money may have moved but we cannot tie it to
 *                               the payment: staff check the statement)
 *   review → closed            (a staff member dealt with it, with a note)
 *
 * Only the last 3 digits of the phone are kept here.
 */
const StkRequestSchema = new mongoose.Schema(
  {
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
    payment: { type: mongoose.Schema.Types.ObjectId, ref: 'ManualPayment', required: true },
    purpose: { type: String, enum: ['deposit', 'balance'], required: true },
    person: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    amount: { type: Number, required: true, min: 1 },
    phoneEnd: String,
    status: { type: String, enum: ['sending', 'sent', 'paid', 'failed', 'review', 'closed'], default: 'sending', required: true },
    checkoutRequestId: String,
    merchantRequestId: String,
    /** What the callback said. Not trusted on its own: the status query decides. */
    callback: { _id: false, at: Date, resultCode: String, amount: Number, receipt: String },
    resultCode: String,
    resultDesc: String,
    receipt: String,
    checks: { type: Number, default: 0 },
    lastCheckedAt: Date,
    reviewReason: String,
    closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    closedAt: Date,
    closeNote: String,
    /** Set while a prompt may still be answered: one at a time per payment. */
    liveKey: String,
  },
  { timestamps: true }
);

const whenText = (field) => ({ unique: true, partialFilterExpression: { [field]: { $type: 'string' } } });
StkRequestSchema.index({ checkoutRequestId: 1 }, whenText('checkoutRequestId'));
StkRequestSchema.index({ liveKey: 1 }, whenText('liveKey'));
StkRequestSchema.index({ status: 1, createdAt: 1 });

module.exports = mongoose.models.StkRequest || mongoose.model('StkRequest', StkRequestSchema);
