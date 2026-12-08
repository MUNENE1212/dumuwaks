# Privacy and Terms: revision draft (December 2026)

**Status: DRAFT for the director. Nothing here is published.** `frontend/src/pages/Privacy.tsx`
and `Terms.tsx` still say "Last Updated: November 1, 2025". This sheet lists what has changed
since then, measured on 2026-12-08, and proposes wording. A lawyer should read the final text
before it goes live. Kenya's Data Protection Act, 2019 applies; check whether Emen Engineering
Limited is registered with the ODPC as a data controller/processor.

## Who the pages should name

Today both pages say "Dumuwaks". The legal entity in `config/brand.ts` is **Emen Engineering
Limited** ("An Emen Tech product"). Proposed: "DumuWaks is operated by Emen Engineering Limited,
Nairobi, Kenya", and give `support@dumuwaks.co.ke` as the privacy contact (that mailbox exists
on our own mail server; `privacy@` does not, so the page now points at `support@`).

## Where personal data goes (measured)

How this was measured: production env **variable names only** (`grep -oE '^NAME=.'` on the live
env, no values), plus `grep -rl "require('<sdk>')" backend/src` for each SDK.

| Service | What it receives | In use? | Evidence |
|---|---|---|---|
| Our own mail server (`mail.ementech.co.ke`, Emen's VPS) | Name and email, in account and booking emails | Yes, once the PR 1 env switch is done (today: an external SMTP relay that is failing) | `docs/runbooks/mail.md` (infra), GAPS M1–M4 |
| MongoDB Atlas | All account, booking and payment records | Yes | `MONGODB_URI` |
| IntaSend | Phone number and amount for M-Pesa collection, escrow and payouts | **Intended, not live**: production has no `INTASEND_*` keys; `/api/v1/payments/config` → `ready:false` | GAPS P15 |
| Safaricom M-Pesa (Daraja) | Phone number and amount (legacy payment path) | Keys set; legacy records only | `MPESA_*` set |
| Cloudinary | Profile photos and work-gallery images | Yes | `config/cloudinary.js`, `CLOUDINARY_*` set |
| Google Firebase (Cloud Messaging) | Device push token | Yes | `services/notification.service.js`, `FIREBASE_*` set |
| Evolution API (self-hosted on our VPS) | WhatsApp number and message text | Installed; 0 paired instances | GAPS P9 |
| Google Fonts | Visitor IP address and user agent, when the page loads fonts | Yes | `frontend/index.html:51-52` |

Configured but **not used by any code path** (no file requires them): Stripe (`payment.service.js`
has no importers), Google Drive (`googleDrive.service.js` has no importers), Twilio (no
`require('twilio')`), Sentry (no SDK in the code). The director may remove these keys from the
env; the pages should not list them.

## Proposed changes, Privacy

1. Date: "Last updated: <date of publication>".
2. Controller: name Emen Engineering Limited, the Nairobi address, and `support@dumuwaks.co.ke`.
3. "Payment information (processed securely via M-Pesa)" → "Your M-Pesa phone number and payment
   amounts. Payments are collected and held by our payment provider, IntaSend, and paid out by
   M-Pesa. We never see your M-Pesa PIN."
4. Sharing: replace "With M-Pesa for payment processing" with the table above in plain words
   (one line per service: what and why).
5. Email: "We send account and booking emails from our own mail server."
6. Retention: state how long booking and payment records are kept (the append-only payment ledger
   is never deleted: say so, and why: accounting and disputes).
7. Rights under the DPA 2019: access, correction, deletion (except the ledger), objection; how to
   ask (support@ or WhatsApp 0799 954 672); answer within the statutory time.
8. Security: passwords hashed (bcrypt); admin accounts use two-factor sign-in; sessions end when
   the password changes.

## Proposed changes, Terms

1. Date and operator, as above.
2. Escrow (already mostly right, lines 46-56): keep "full price held until you confirm", the 7-day
   dispute hold, the 3-day auto-release and the 14-day auto-refund (from `config/fees.js`). Add:
   "Payments open once M-Pesa collection is switched on" until P15 is closed.
3. Fees: "DumuWaks keeps 7.5% of the job price, plus 16% VAT on that fee, from the technician's
   share" (`config/fees.js`). State the cancellation tiers (0-75%) with the table from fees.js.
4. Technicians: ID-verified badge means DumuWaks checked an ID; it is not a guarantee of work
   quality (matches the FAQ).
5. Remove anything about donations (the `/donate` page was removed in PR 3, GAPS P13).

## Not for code to decide

Wording, the retention periods, the ODPC registration and whether to keep Google Fonts (or
self-host them, which removes a processor) are the director's calls.
