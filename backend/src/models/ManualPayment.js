const mongoose = require('mongoose');

/**
 * One amount to receive from a customer, or to send to a technician or back to
 * a customer, for one booking. services/payments/manual.service.js is the only
 * writer. What was really received or sent is kept, not only what was asked.
 */
const IN = ['deposit', 'balance'];
const OUT = ['payout', 'refund'];
const person = { type: mongoose.Schema.Types.ObjectId, ref: 'User' };

const ManualPaymentSchema = new mongoose.Schema(
  {
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'Booking', required: true, index: true },
    purpose: { type: String, enum: [...IN, ...OUT], required: true },
    person: { ...person, required: true }, // who pays (in) or is paid (out)
    amountDue: { type: Number, required: true, min: 1 },
    amount: { type: Number, min: 0 }, // what M-Pesa says moved
    code: String, // upper case; one code can never pay twice
    // due → submitted (the customer typed a code) → confirmed. Out: due → confirmed.
    status: { type: String, enum: ['due', 'submitted', 'confirmed', 'cancelled'], default: 'due', required: true },
    submittedAt: Date,
    decidedBy: person,
    decidedAt: Date,
    sentTo: String, // out: method and last digits
    /** in: how it was confirmed: a code checked by staff, or a Daraja STK prompt Safaricom confirmed. */
    via: { type: String, enum: ['code', 'stk'] },
    stk: { type: mongoose.Schema.Types.ObjectId, ref: 'StkRequest' },
    refusals: [{ _id: false, code: String, reason: String, by: person, at: Date }],
    /** Set while open, so a booking has at most one open row per purpose. */
    openKey: String,
  },
  { timestamps: true }
);

const whenText = (field) => ({ unique: true, partialFilterExpression: { [field]: { $type: 'string' } } });
ManualPaymentSchema.index({ code: 1 }, whenText('code'));
ManualPaymentSchema.index({ openKey: 1 }, whenText('openKey'));
ManualPaymentSchema.index({ status: 1, submittedAt: 1 });

ManualPaymentSchema.statics.IN = IN;
ManualPaymentSchema.statics.OUT = OUT;

module.exports = mongoose.models.ManualPayment || mongoose.model('ManualPayment', ManualPaymentSchema);
