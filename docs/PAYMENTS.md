# Payments

There are two ways a booking is paid. `paymentProvider` on the booking says which:

| Provider | When | How |
|---|---|---|
| `manual_mpesa` | **Now** (the default while IntaSend is not set up) | M-Pesa to our own Till or Paybill, confirmed by staff by hand |
| `intasend` | When IntaSend keys are live | STK push into an escrow wallet, paid out automatically |
| `legacy` | Old records only | 20% booking fee |

What the site tells people about paying comes from `paymentWording.json`
(three copies: `backend/src/config`, `frontend/src/config`, `seo/src/lib`;
`tests/paymentWording.test.js` keeps them the same and fails if any page
promises escrow while payments are by hand). Change `provider` there when
the way we take money changes.

## Manual M-Pesa (`manual_mpesa`)

Code: `backend/src/services/payments/manual.service.js`, routes
`/api/v1/manual-payments`, models `ManualPayment` and `ManualLedgerEntry`.
Tests: `backend/tests/manualPayments.test.js`. Staff page: `/payments-desk`.

### Switched off until we have a number

```
MANUAL_MPESA_ENABLED=false   # true only once the number below is checked
MPESA_PAY_TYPE=              # till | paybill
MPESA_PAY_NUMBER=            # 5 to 7 digits
MPESA_PAY_NAME=              # the name M-Pesa shows the customer, exactly
DEPOSIT_PERCENT=20
```

Switched off, no number is shown anywhere, codes are refused, nothing is
due, and the booking page tells the customer to message us on WhatsApp.
Switched on with a missing or malformed type, number or name, **the server
refuses to start** (`assertSafe`), so customers are never shown a blank or
wrong number.

Before switching on: read the number and the name back character by
character from the Safaricom paperwork with the director, then pay KES 10
to it from a staff phone and check the name M-Pesa shows. A lawyer should
confirm that holding a customer's deposit is allowed for our business type.

### The flow

1. Technician accepts → a **deposit** of `DEPOSIT_PERCENT`% is due.
2. Customer pays to the Till/Paybill (Paybill account = booking number) and
   types the M-Pesa code. A code is only a claim.
3. Support or an admin finds the code on the M-Pesa statement and types the
   **amount the statement shows**. If it differs, they are shown the
   difference and must say "yes, that arrived": short means the rest is
   asked for, extra goes back as a refund. A code not on the statement is
   sent back with a reason the customer reads.
4. The technician cannot mark *en route* (402) until the deposit is confirmed.
5. After the customer confirms the work, the **balance** is due, the same way.
6. With everything in, the technician's share (price minus 7.5% fee and its
   VAT) appears under **To send**. Only an admin sends it, by hand, and types
   the M-Pesa code of that payment. It is refused when the payout number is
   missing or changed in the last 24 hours, when the amount differs, or twice.
7. Cancellation follows `config/fees.js` tiers on what was paid; a technician
   cancelling returns everything.
8. A problem report (`POST /bookings/:id/dispute`) stops every payout. An
   admin closes it with a refund amount and notes both people read; the rest
   goes to the technician.

### How it stays correct

- `settle()` works out from the booking and the money really moved what is
  owed next, and makes the open rows match. It is safe to run any number of
  times and runs under a per-booking `JobLock`, so two staff clicking at once
  give one result.
- One M-Pesa code pays once, across every booking (partial unique index).
- Staff cannot confirm, send or decide on a booking they are part of.
- `ManualLedgerEntry` is append-only: the model refuses updates and deletes.
  Every confirm, refusal, payout and decision is also in `AdminAudit`.
- **Daily close** lists every code in and out for a Nairobi day. Each must be
  on that day's M-Pesa statement with the same amount. It also shows what was
  received and not yet sent on.

### Daraja STK push (built, switched off)

The customer taps **Send the M-Pesa prompt**, enters their PIN on the phone,
and the payment confirms itself. It is an extra way to pay into the same flow
above: the same `ManualPayment` rows, the same ledger, the same daily close.
Typing a code stays available beside it.

Code: `config/daraja.js` (switch and checks), `services/payments/daraja.client.js`
(OAuth, push, query), `services/payments/stk.service.js` (the rules),
`models/StkRequest.js`, `routes/daraja.routes.js` (callback),
`jobs/stk.jobs.js` (every minute). Tests: `backend/tests/darajaStk.test.js`.

```
Customer ─tap─▶ POST /manual-payments/bookings/:id/stk
                 │ StkRequest saved as "sending" (one live per payment)
                 ▼
             Daraja STK push ──▶ PIN prompt on the phone
                 │
   Safaricom ─callback─▶ POST /payments/daraja/stk/<secret>   (only a trigger)
                 │                     │
                 ▼                     ▼
        every minute: STK query  ◀── the ONLY answer acted on
                 │
   paid + receipt + same amount ──▶ manual.confirmFromStk: row confirmed
                 │                   with the receipt as its code, via "stk";
                 │                   ledger, booking, notices as for staff
   failed (cancelled, PIN, funds) ─▶ nothing moved; the customer is told why
   anything else ──────────────────▶ REVIEW: staff alert, Payments desk
```

**What goes to review** (money may have moved; a person looks at the
statement): the push got no answer (never re-sent); no answer from Safaricom
in 15 minutes; paid but no receipt in 10 minutes; a different amount; paid
but the payment changed meanwhile (cancelled, another code typed); a receipt
already used; "failed" with a receipt. Staff settle it the usual way, then
close it with a note (audited).

**Switched on only when all of these hold** (otherwise it stays off, the
reason is logged at start, and nothing else changes; a wrong setting never
stops the server):

- `DARAJA_STK_ENABLED=true` and manual M-Pesa on (`MANUAL_MPESA_ENABLED`).
- Every setting below present.
- Sandbox keys are refused on the live site, live keys anywhere else.
- STK pays the **same number** customers are shown (`MPESA_PAY_NUMBER`).
- The callback secret is 32+ characters.

```
DARAJA_STK_ENABLED=false
DARAJA_ENV=production              # sandbox for a test server only
DARAJA_CONSUMER_KEY=               # NEW app on our own shortcode, never the old keys
DARAJA_CONSUMER_SECRET=
DARAJA_PASSKEY=                    # Lipa na M-Pesa Online passkey from Safaricom
DARAJA_SHORTCODE=                  # paybill number; for a till, the store number
DARAJA_TILL=                       # till only: the till number (= MPESA_PAY_NUMBER)
DARAJA_CALLBACK_SECRET=            # openssl rand -hex 24
# DARAJA_CALLBACK_BASE=https://dumuwaks.co.ke
# DARAJA_STK_PER_10_MIN=5
```

**Going live, in order:**

1. The director gets our own Till or Paybill, and Lipa na M-Pesa Online
   (STK) on it from Safaricom. The manual flow runs on it first.
2. A new Daraja app on that shortcode (the old credentials are treated as
   leaked: server compromise found 2026-12-19).
3. On a test server: `DARAJA_ENV=sandbox`, shortcode 174379, pay KES 1 from a
   staff phone, check each outcome: paid, cancelled, wrong PIN, no answer.
4. On the live site: set the settings, `pm2 reload dumuwaks-backend
   --update-env`, check the log says `Daraja STK: on (production, …)`, pay
   KES 10 to a staff booking, see it confirmed and on the daily close.
5. Payouts (B2C) need separate Safaricom approval and stay manual.

The legacy integration (`config/mpesa.js`, `MPESA_*`, `/payments/mpesa/*`) is
for records from before; nothing new uses it.

**Cards:** compare Paystack if customers ask. Direct Stripe is out for a
Kenyan company today.

---

# IntaSend escrow (`intasend`)

Every booking's full agreed price is collected by M-Pesa into an IntaSend
escrow wallet. It stays there until the customer confirms the work (or 3 days
pass after completion with no problem reported), then goes to the technician.
Cancellations and disputes send money back to the customer.

```
Customer ──STK push──▶ IntaSend ESCROW wallet (WORKING, can_disburse)
                         ├─ technician share ──▶ M-Pesa B2C / PesaLink bank
                         ├─ platform share  ──▶ SETTLEMENT wallet (Emen revenue)
                         └─ refunds         ──▶ the M-Pesa number that paid
```

Code: `backend/src/services/payments/` · Tests: `backend/tests/payments.test.js`.

## Money rules

| Rule | Value (source: `backend/src/config/fees.js`) |
|---|---|
| Customer pays | the agreed price, nothing added |
| Platform fee | 7.5% (min KES 50, max KES 5,000) + 16% VAT, taken from the technician's share |
| Technician receives | 91.3% of the price for typical jobs |
| IntaSend collection & payout charges | absorbed by the platform share |
| Auto-release | 3 days after the technician marks the job done, if nothing is reported |
| Auto-refund | 14 days after payment if the job never started |
| Cancellation by customer | >24 h: 0% · 6–24 h: 25% · 2–6 h: 50% · <2 h: 75% goes to the technician (less platform fee) |
| Cancellation by technician/admin | full refund |
| Dispute | money frozen; admin resolves: technician / customer / split |
| Minimum job | `MIN_JOB_AMOUNT` (default KES 500) — below it charges exceed the fee |

## How it stays correct

- **Ledger.** `LedgerEntry` is append-only (updates/deletes throw). Each escrow's
  held balance = Σin − Σout; across all escrows it must equal the escrow
  wallet's balance. `jobs/payments.jobs.js` reconciles daily at 06:00 EAT and
  alerts staff (socket + WhatsApp to `PAYMENTS_ALERT_PHONE`) on any difference.
- **IntaSend is the source of truth.** Webhooks are only a trigger: the
  collection or payout status is re-read from IntaSend before anything is
  recorded. Amount and `api_ref` must match.
- **Exactly once.** Status changes are compare-and-set; ledger entries,
  payouts and webhook events have unique keys. Webhook + poller racing, a
  double tap on "Pay", or a customer confirming twice all produce one effect.
- **No double payouts.** A payout is marked `initiated` before IntaSend is
  called. A timeout (outcome unknown) goes to **needs review** and is never
  re-sent automatically.
- **Held for a human:** payouts above `PAYOUT_APPROVAL_THRESHOLD` (default
  KES 50,000), payouts to details changed in the last 24 h, technicians with no
  payout details, and every failed payout. Admins approve in **Admin → Finance**.
- **Payout details** need a 6-digit code sent to the receiving M-Pesa line (or
  the account phone for a bank). A change alerts the account phone.
- **Sandbox keys are refused in production** and live keys outside it
  (`config/payments.js#assertSafe`).

## Setup

1. **IntaSend account** — sign up at <https://payment.intasend.com> and complete
   business verification: director ID, certificate of incorporation, CR12, KRA
   PIN, business details, live screening. Before going live, ask IntaSend for:
   - their **CBK authorisation** letter, and how client funds are held (trust
     account at which bank) — the escrow relies on it;
   - the actual **B2C and PesaLink charges** (their pricing page and API docs
     disagree: KES 100 vs KES 10);
   - confirmation that `send-money/initiate` debits the `wallet_id` passed
     (the escrow wallet) and honours `idempotency_key`.
2. **Keys** — dashboard → Settings → API Keys (sandbox first).
3. **Escrow wallet**
   ```bash
   cd backend
   INTASEND_ENV=sandbox INTASEND_SECRET_KEY=ISSecretKey_test_... npm run payments:setup
   # → INTASEND_ESCROW_WALLET_ID=XXXXXX
   ```
4. **Webhook** — dashboard → Webhooks → URL
   `https://dumuwaks.co.ke/api/v1/payments/intasend/webhook`, and a long random
   challenge (`openssl rand -hex 24`) → `INTASEND_WEBHOOK_CHALLENGE`.
5. **Backend env**
   ```
   PAYMENTS_ENABLED=true
   INTASEND_ENV=sandbox            # live in production
   INTASEND_PUBLISHABLE_KEY=ISPubKey_...
   INTASEND_SECRET_KEY=ISSecretKey_...
   INTASEND_ESCROW_WALLET_ID=...
   INTASEND_WEBHOOK_CHALLENGE=...
   PAYOUT_APPROVAL_THRESHOLD=50000
   MIN_JOB_AMOUNT=500
   PAYMENTS_ALERT_PHONE=254799954672
   ```
   `pm2 reload dumuwaks-backend --update-env`. Jobs start on PM2 instance 0 only.

Every booking uses escrow (`booking.paymentProvider` defaults to `intasend`).
Until `PAYMENTS_ENABLED=true` and the keys are set, the booking page tells the
customer payments are being switched on instead of showing the Pay button. The
old 20% booking-fee path is kept only so historical records still read; the
test bookings from before launch were removed on 2026-09-26 (backup in
`~/dumuwaks-backups/2026-09-26-before-job-cleanup/` on the workstation).

## Sandbox test (before going live)

1. Customer books; technician accepts; customer taps **Pay** with their own
   Safaricom number (sandbox reverses test amounts within 48 h) — KES 10 is enough.
2. Booking shows **Held**; technician can start travel (before that the API
   returns 402).
3. Technician marks done; customer confirms → payout to IntaSend's test number
   `254708374149` (set it as the technician's payout number).
4. Admin → Finance: **Reconcile now** shows a zero difference.
5. Repeat with a cancellation and a dispute split.

## API

| Route | Who |
|---|---|
| `GET /api/v1/payments/config` | public |
| `POST /api/v1/payments/intasend/webhook` | IntaSend (challenge) |
| `GET /api/v1/payments/bookings/:id/escrow` | booking parties, staff |
| `POST /api/v1/payments/bookings/:id/escrow/pay` `{phone}` | customer |
| `POST /api/v1/payments/bookings/:id/escrow/topups` `{amount, reason}` | technician |
| `POST /api/v1/payments/bookings/:id/escrow/topups/:topupId` `{approve, phone}` | customer |
| `POST /api/v1/payments/bookings/:id/escrow/dispute` `{reason}` | booking parties |
| `GET/PUT /api/v1/payments/payout-destination`, `POST …/verify` `{code}` | technician |
| `GET /api/v1/payments/bank-codes` | signed in |
| `GET /api/v1/payments/admin/overview · payouts · escrows · escrows/:id · reconciliation` | support, admin |
| `POST /api/v1/payments/admin/payouts/:id/approve`, `/escrows/:id/resolve`, `/reconciliation` | admin |
| `POST /api/v1/payments/admin/payouts/:id/refresh` | support, admin |

The Daraja-based routes (`/payments/mpesa/*`, `/payments/payouts/*`,
`/bookings/:id/booking-fee/*`) remain for legacy bookings only; the STK route
refuses escrow bookings.
