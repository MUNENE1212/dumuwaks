# DRAFT — not published. Needs the director's approval and a lawyer's check.

Replaces the "Payments" list in `frontend/src/pages/Terms.tsx` (lines 48-52) while
`paymentWording.json` has `provider: manual_mpesa`. Do not change the live Terms until approved.

**Payments**

- When the technician accepts, the customer pays a deposit of 20% of the agreed price by
  M-Pesa to DumuWaks' Till or Paybill shown on the booking page. The booking is confirmed when
  our staff have found the payment on our M-Pesa statement.
- The technician travels only after the deposit is confirmed.
- After the customer confirms the work, the balance is due the same way.
- When the full price is received, DumuWaks sends the technician their share (the price less a
  7.5% platform fee and VAT on that fee) to their registered M-Pesa or bank account.
- Cancellation: more than 24 hours before the scheduled time, the deposit is returned in full.
  Within 24 hours, 6 hours and 2 hours, 25%, 50% and 75% of it goes to the technician for the
  slot they kept. If the technician cancels, everything paid is returned.
- Refunds are sent to the M-Pesa number that paid, by our staff.
- If either person reports a problem before the work is confirmed, no payout is made until our
  team has spoken to both and decided, in writing, what is refunded and what is paid.
- Only pay to the number shown on your booking page, and only when M-Pesa shows the name
  printed there. DumuWaks staff will never ask you to pay a personal number.

**Questions for the lawyer**

1. May DumuWaks hold customers' deposits in its own Till/Paybill for an agreed service,
   or does that need a payment-service licence from the Central Bank of Kenya?
2. Is the cancellation tier a fair term under the Consumer Protection Act 2012?
3. What must the Privacy Policy add about M-Pesa codes, names and numbers we keep
   (we keep them for the ledger and the daily close)?

**Privacy Policy addition (draft)**

> When you pay by M-Pesa we keep the transaction code, amount, time and the name and number
> M-Pesa shows, to confirm your payment, send refunds and payouts, and keep accounts as the
> law requires.
