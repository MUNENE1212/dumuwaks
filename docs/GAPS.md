# DumuWaks gap register

> **Doc status: CURRENT.** Created 2026-12-08 by PR 1 (mail + verification + reset).
> PR 2 (staff accounts) and PR 3 (ease of use) update it. Every row names the
> command or `file:line` behind it. Measured on the box (`ssh baitech-vps`) and
> in production Mongo, **counts and domains only**.

**Severity:** `blocks` = stops a person doing the thing they came for ·
`degrades` = works badly, or will fail quietly · `cosmetic`.
**Owner:** `code` (a PR) · `box` (VPS infrastructure) · `director` (a decision or
an account only the director holds).

## Mail

| # | Gap | Evidence | Severity | Owner | Status | PR |
|---|---|---|---|---|---|---|
| M1 | The old relay (Brevo) refuses our SMTP login, so no verification or reset email has gone out since at least November. | `transporter.verify()` on the box with the live env, 2026-12-08: `EAUTH 535 5.7.8 Authentication failed`. | blocks | box + code | **Fixed on the box, waiting on DNS (M5).** `dumuwaks.co.ke` is now a mail domain on `mail.ementech.co.ke`; the new env is staged at `/var/www/dumuwaks/shared/backend.env.next` and goes live after M5 passes. | PR 1 |
| M2 | `EMAIL_FROM` was an `@ementech.co.ke` address sent through Brevo. ementech.co.ke publishes strict DMARC (`aspf=s; adkim=s; p=quarantine`), so these failed alignment. | `dig +short TXT _dmarc.ementech.co.ke`; live env `EMAIL_FROM` domain. | degrades | box | Fixed by the staged env: `EMAIL_FROM=noreply@dumuwaks.co.ke`, DKIM `d=dumuwaks.co.ke`, envelope sender = From. | PR 1 |
| M3 | `CLIENT_WEB_URL` is the old host `https://dumuwaks.ementech.co.ke`, so links reach the site only through a 301. | `grep ^CLIENT_WEB_URL= /var/www/dumuwaks/shared/backend.env` | degrades | box + code | Staged env sets `https://dumuwaks.co.ke`. Code now logs one line at boot when the value is missing or not allowed, and in production links fall back to the canonical host (`backend/src/config/clientUrl.js`). | PR 1 |
| M4 | `ADMIN_EMAIL` (a domain we do not own) and `ADMIN_PASSWORD` sit in the live env. Nothing reads them. | `grep -rn "ADMIN_EMAIL\|ADMIN_PASSWORD" backend seo frontend` (excluding node_modules): no matches. | degrades (dormant credential) | box | Removed from the staged env and from `backend/.env.example`. Gone from the live file when the staged env goes live. | PR 1 |
| M5 | **DNS for `dumuwaks.co.ke`**: no SPF, no DKIM and no DMARC. The brief said the MX was null (`0 .`). **Measured, it is `0 dumuwaks.co.ke.`**, and that host's A record is the VPS (69.164.244.165), so inbound mail already reaches our Postfix. The records below are still needed to send well. | `dig +short MX dumuwaks.co.ke @ns1.host-ww.net` → `0 dumuwaks.co.ke.`; `dig +short A dumuwaks.co.ke` → `69.164.244.165`; TXT, `mail._domainkey`, `_dmarc` all empty. | blocks (until done) | **director** | Open. Records in [DNS records for the director](#dns-records-for-the-director). | — |
| M6 | Nothing watched the mail login, so the 535 went unnoticed for weeks. | No mail check in `/health` before this PR. | degrades | code + box | `/health` now reports `mail: ok\|auth_failed\|unreachable\|unconfigured\|unknown\|error`, checked at boot and every 30 min (`backend/src/services/email.service.js`). **Follow-up for baitech-infra:** alert on `mail != ok` in `monitoring/services.yaml` / `collect-health.sh`. | PR 1 (code); infra follow-up open |
| M7 | No runbook for adding a mail domain, mailbox or DKIM key. | `ls baitech-infra/docs/runbooks` | degrades | box | Written: baitech-infra `docs/runbooks/mail.md` (separate PR in that repo). | infra PR |
| M8 | Dovecot `passwd` holds two hash schemes: 13 `SSHA256` and 2 `SHA512-CRYPT`. The docs said SSHA256 only. | `grep -o "{[A-Z0-9-]*}" /etc/dovecot/passwd \| sort \| uniq -c` | cosmetic | box | Recorded in the runbook; new entries use SSHA256. | — |
| M9 | Postfix warns on every command: "using backwards-compatible default settings". | `postfix check` output. | cosmetic | box | Open. Set `compatibility_level` only after reading what changes; not done here so as not to change ementech.co.ke mail behaviour. | — |
| M10 | Booking-confirmation, new-job and payment-receipt emails have templates but **no callers**, so they are never sent. | `grep -rn "sendBookingConfirmationEmail\|sendNewBookingToTechnician\|sendPaymentReceipt" backend/src` → definitions only. | degrades | code | Open. Templates are now branded and tested, ready to be wired to booking/payment events. | — |
| M11 | `brand.registry.json` lists the DumuWaks email as `dumuwaks@ementech.co.ke`. The file is a vendored copy, and CI fails when it drifts from the estate registry. | `brand.registry.json` → `brands.dumuwaks.email`; `.github/workflows/ci.yml` brand check. | cosmetic | director (estate) | Open. Change the master registry (ementech-website) to `support@dumuwaks.co.ke` first, then sync. Emails already use `SUPPORT_EMAIL`. | — |

## Accounts and auth

| # | Gap | Evidence | Severity | Owner | Status | PR |
|---|---|---|---|---|---|---|
| A1 | **Password reset never worked, in the UI or the API.** The frontend had no `/forgot-password` or `/reset-password/:token` route, and the controller wrote `resetPasswordToken`/`resetPasswordExpire`, fields the schema does not have (`passwordResetToken`/`passwordResetExpires`), so Mongoose dropped them. | `frontend/src/App.tsx` (no routes); `backend/src/models/User.js:235-236` versus the old `auth.controller.js:427-433`. Production: `resetPasswordToken` 0 docs, `passwordResetToken` 0 docs. | blocks | code | **Fixed.** Pages added, controller uses the model's `generatePasswordResetToken` (sha256, 1 h, single use). | PR 1 |
| A2 | Reset did not log out other sessions, and returned a JWT, which skipped 2FA for accounts that have it. | old `auth.controller.js:resetPassword` | degrades (security) | code | **Fixed.** `passwordChangedAt` makes `protect` and the socket handshake refuse older tokens; no token is returned; a "password changed" email goes out. | PR 1 |
| A3 | Resend-verification told strangers whether an account exists ("Email is already verified" 400; a 500 when mail failed, but a 200 for unknown addresses). | old `auth.controller.js:resendVerificationEmail` | degrades (security) | code | **Fixed.** Always 200 with one message; a logged-in person asking for their own address gets `sent: true/false`. | PR 1 |
| A4 | `forgot-password` and `resend-verification` shared one limiter instance and key, so a resend used up the reset allowance. Keys were case-sensitive. `verify-email` had no limiter. | old `auth.routes.js`, `rateLimiter.js:passwordResetLimiter` | degrades | code | **Fixed.** Separate `verificationLimiter`, a `tokenLimiter` on both token routes, lowercased email keys. | PR 1 |
| A5 | The socket handshake ignored logout revocation, account status and password changes. | `backend/src/config/socket.js` `io.use` | degrades (security) | code | **Fixed.** Same rules as `protect`. | PR 1 |
| A6 | Verify-email could not tell "already verified" from "invalid", so a second tap looked like an error. The dashboard resend gave no feedback when the mail failed. | old `auth.controller.js:verifyEmail`, `EmailVerificationBanner.tsx` | degrades | code | **Fixed.** Codes `VERIFIED/ALREADY_VERIFIED/TOKEN_EXPIRED/TOKEN_INVALID`, each with its next action; resend disables itself for 60 s and says whether the mail went out. | PR 1 |
| A7 | Unverified users: 8 customers and 4 technicians. Their links never arrived (M1). | prod `users` aggregate: customer 22 (14 verified), technician 15 (11 verified). | blocks | director | Script ready: `backend/src/scripts/resend-verification.js` (dry by default; `--apply` needs `--role` and `--limit`). **Not run.** | PR 1 |
| A8 | **The 2 admin and 2 `employee` accounts cannot log in at all.** They have no `status` field (they carry `isActive`, which this schema does not define), and login refuses `status !== 'active'` with "Account is undefined". | prod: the 4 staff docs show `status=undefined isActive=true`; `auth.controller.js` login status check. | blocks | code + director | **Fixed in code, waiting on the director.** `backend/src/scripts/provision-staff.js` creates `admin@`/`support@dumuwaks.co.ke` active and verified, with no known password, and emails each mailbox a reset link. `--retire-old-admins` sets the old two inactive and refuses until a new admin with 2FA has logged in within 24 h. Dry run in PR 2. | PR 2 |
| A9 | `employee` is not in the `User.role` enum, and 2 users have it. | `backend/src/models/User.js:196`; prod aggregate. | degrades | director decides, code | **Ready, the director decides:** `--map-employee-to support\|inactive` (inactive = role customer, status deactivated). Code can no longer write a role outside the enum by any Mongoose path (update hooks; test in `staffAccounts.test.js`). | PR 2 |
| A10 | No `support` account exists, so nobody can work the support dashboard or WhatsApp desk. | prod aggregate: support 0. | blocks | code + director | **Fixed in code:** `support@dumuwaks.co.ke` comes from `provision-staff.js`; support lands on `/support-dashboard` and sees only what its role may use. | PR 2 |
| A11 | **2FA has never worked.** The controller reads and writes `twoFactorAuth`; the schema defines `twoFactorSecret`/`twoFactorEnabled`, so setup saves nothing and enable always says "set up 2FA first". The frontend had no 2FA step at all. | `auth.controller.js` (`twoFactorAuth` ×9) versus `User.js:237-238`; prod `twoFactorAuth` 0 docs. | blocks (admin 2FA, C2) | code | **Fixed.** Uses `twoFactorSecret` (encrypted with `ENCRYPTION_KEY`) and `twoFactorEnabled`; login has a code step; `/setup-2fa` page. Admins without 2FA get 403 `TWO_FACTOR_REQUIRED` on everything except me/setup/enable/logout, and the app sends them to setup; admins cannot turn 2FA off. | PR 2 |
| A12 | `lastLogin` is not in the schema, so it is never stored. "Last login" can only come from `loginHistory`, which only 8 of 41 users have. | prod: `lastLogin` 0 docs; `loginHistory` non-empty on 4 customers and 4 technicians. | degrades | code | **Fixed.** `lastLogin` is in the schema; `loginHistory` entries now store `device` (they wrote `userAgent`, which the schema drops). The last-admin guard reads both. | PR 2 |
| A13 | Login allows 6-character passwords client-side; Register and the API need 8 with mixed classes. | `frontend/src/pages/Login.tsx` `loginSchema` | cosmetic | code | **Fixed.** Login only requires a password (the rules belong to choosing one, not typing one); show/hide, `current-password` autofill; the dead "Remember me" box is gone. | PR 3 |

## Product, routes and API

| # | Gap | Evidence | Severity | Owner | Status | PR |
|---|---|---|---|---|---|---|
| P1 | 0 bookings and 0 payments, ever; 41 users. | prod counts | — | director | Context for D3: no social proof yet. | — |
| P2 | Service categories are off-trade (beauty, nannies, DJs). The trades script from #45 has not been applied. | prod `servicecategories` active 11; `backend/src/scripts/seed-trade-categories.js` | blocks (finding a fundi) | director | Open: `seed-trade-categories.js --apply`. | — |
| P3 | `public.routes.js` is not mounted, so `/api/public/stats` and `/api/public/reviews` return 404, and `HonestStats`/`HonestTestimonials` call them. | `curl -o /dev/null -w %{http_code} https://dumuwaks.co.ke/api/public/stats` → 404; route-table diff. | degrades | director (mount = wider public surface) + code | **Closed in code:** nothing rendered `HonestStats`/`HonestTestimonials` (no importers), so they are deleted; no page calls `/api/public/*`. Mounting `public.routes` stays the director's call. | PR 3 |
| P4 | Also never mounted: `diagnostic.routes`, `dumubot.routes`, `portfolio.routes`. `PortfolioUploadModal` posts to `/portfolio` → 404. | route-table diff (below) | degrades | code | **Closed in code:** `PortfolioUploadModal` had no importers and is deleted. `diagnostic`/`dumubot`/`portfolio` routes stay unmounted. | PR 3 |
| P5 | **Support desk dead buttons:** the frontend calls `PATCH /support/tickets/:id/assign`, `PATCH …/status` and `POST …/close`; the backend has `PUT` for all three. `GET /support/performance` does not exist. | `frontend/src/services/support.service.ts:220,239,286,305` versus `backend/src/routes/support.routes.js:79-126` | blocks (support agent) | code | **Fixed.** Assign, status and close use `PUT`; the unused performance call is removed. The ticket status change in `TicketDetailModal` was the visible dead button. | PR 2 |
| P6 | Admin panels call 15 endpoints that do not exist: escrow (list, stats, export, release, refund, bulk-release), disputes (list, one, resolve), transactions (list, one, export, M-Pesa lookup), reports (financial, service, technician, export) and the activity log. | route-table diff; `frontend/src/services/admin.service.ts` | degrades | code | **Hidden in PR 2:** Escrow Management, Transactions, Disputes, Technicians, Reports and Statistics left the admin sidebar (real escrow, payouts and disputes are on Finance); the old `/admin` page that shadowed the new dashboard and `/admin/reports` were removed. Building the missing endpoints is later work. | PR 2 |
| P7 | `updateBookingStatus` calls `PUT /bookings/:id/status`, which does not exist. Nothing calls the thunk. | `frontend/src/store/slices/bookingSlice.ts:232`; `grep updateBookingStatus(` → no callers | cosmetic | code | **Fixed.** The thunk and its reducer cases are deleted. | PR 3 |
| P8 | Three booking entry routes: `booking-flow`, `booking/create` and `book`. | `frontend/src/App.tsx` | degrades | code | **Fixed.** `/booking-flow` is the one route. `/booking/create` and `/book` redirect to it keeping state and query (`ToBookingFlow`); FindTechnicians, the diagnostic bot and the diagnostic flow link to it directly; the deprecated `CreateBooking` page is deleted. Test in `EaseOfUse.test.tsx`. | PR 3 |
| P9 | The Evolution gateway on `:8083` has 0 instances (never paired). | brief §1.14 | — | director | The strategy retires it. | — |
| P10 | nginx still has the `api.ementech.co.ke` block (6 lines). The name has no DNS, and its certificate expires **2026-12-18**. | `grep -c api.ementech.co.ke /etc/nginx/sites-available/dumuwaks` → 6; `openssl x509 -enddate` → `Dec 18 01:06:50 2026 GMT`; `dig +short A api.ementech.co.ke` → empty | degrades (renewal will fail and alert) | **director** | Open: remove the block (stage → `nginx -t` → atomic move → reload), then `certbot delete --cert-name api.ementech.co.ke`, **before 2026-12-18**. | — |
| P11 | PRs #41–#44 need a rebase onto router 7 and zod 4. | brief §1.16 | — | code | Open. PR 1 touches `App.tsx` (two routes added), `Login.tsx` and `Input.tsx`. | — |
| P12 | No background art; `public/images` holds only logos and the OG image. | `ls frontend/public/images` | cosmetic | code | **Fixed.** `frontend/public/art/tools-tile.svg` (480 px, 1.45 KB gzipped, line art, 6 lucide glyphs ISC + 9 drawn here) and `<ToolsBackdrop />` on the Home hero (slow drift, off under reduced motion), the auth screens and the first-booking state. Tests in `ToolsBackdrop.test.tsx`. | PR 3 |
| P13 | `/donate` asked the public for money with details that cannot be right: M-Pesa **Paybill 400200, account "DUMUWAKS"**, and "Equity Bank, account **0123456789**, Dumuwaks Ltd" (a placeholder number under a name that is not the legal entity), plus `partnerships@dumuwaks.co.ke`, which does not exist. Nothing linked to it, but the URL was live. | `frontend/src/pages/Donate.tsx:167,183-185,261` (before PR 3) | blocks (money could be lost) | code + director | **Fixed:** route and page removed. If DumuWaks wants donations, the director supplies verified payment details first. | PR 3 |
| P14 | Careers lists four unpaid "Volunteer" roles for a limited company and asks applicants to fork the repository. | `frontend/src/pages/Careers.tsx:7-30,244-247` | degrades (legal/brand) | **director** | Open: decide whether to keep, pay, or remove the page (Footer links it). Applications now go to `join@` (exists) instead of `careers@` (did not). | — |
| P15 | **Customers cannot pay.** Every booking is escrow through IntaSend, but production has no `INTASEND_*` keys, so `/api/v1/payments/config` returns `ready:false`. The booking page said "we'll message you on WhatsApp", which nothing does (P9). | `ssh … grep -oE '^INTASEND[A-Z_]*=' backend.env` → none; `curl localhost:5000/api/v1/payments/config` → `"escrow":true,"ready":false` | **blocks (market)** | **director** | Open: IntaSend account and live keys into the env (`INTASEND_PUBLISHABLE_KEY`, `INTASEND_SECRET_KEY`, `INTASEND_ENV=live`, `INTASEND_SETTLEMENT_WALLET_ID`). PR 3 changed the message to a WhatsApp-us link a person answers. | PR 3 (copy) |
| P16 | Dead controls on the journeys: Support's "Call Us +254 700 000 000" and "support@handylink.com" (placeholder number, another product's address); support desk refresh (no handler), Knowledge Base, View Reports, Set Status; chat voice/video/more; message emoji/attach; post "Report"; comment "Like"; post "Comment". | static scan for `<button>` without a handler + the walks | degrades | code | **Fixed.** Support shows the brand number (WhatsApp/call) and `BRAND.email`; refresh reloads tickets; "View all tickets" filters; Comment focuses the comment box; the rest are removed until a feature exists. Test in `EaseOfUse.test.tsx`. | PR 3 |


## Config, legal, SEO, PWA

| # | Gap | Evidence | Severity | Owner | Status | PR |
|---|---|---|---|---|---|---|
| C1 | Env drift. Read by the code but missing from `.env.example`: `ALLOW_LIVE_PAYMENTS_OUTSIDE_PROD ALLOW_SANDBOX_PAYMENTS_IN_PROD DEBUG DISABLE_RATE_LIMIT GOOGLE_CREDENTIALS_JSON GOOGLE_DRIVE_FOLDER_ID GOOGLE_SERVICE_ACCOUNT_KEY_PATH INTASEND_BASE_URL MONGO_URI MPESA_B2C_TIMEOUT_URL NODE_APP_INSTANCE PAYOUT_CHARGE_BEARER PLATFORM_FEE_PERCENTAGE REDIS_URL WHATSAPP_DEFAULT_CC WHATSAPP_SEND_INTERVAL_MS`. In the example but never read: 37 names, among them `ENABLE_EMAIL_VERIFICATION` (read nowhere since #45), `ENABLE_2FA`, `JWT_REFRESH_SECRET`, `SESSION_SECRET`, `TWILIO_*`, `STRIPE_PUBLISHABLE_KEY`, `SMILE_*`, `AGORA_*`. | `grep -rhoE "process\.env\.[A-Z0-9_]+" backend/src` versus `grep -oE "^[A-Z][A-Z0-9_]*=" backend/.env.example` | cosmetic | code | PR 1 fixed the mail block, `CLIENT_WEB_URL(_ALLOW)`, `SUPPORT_EMAIL` and removed `ADMIN_*`. The rest is open. | PR 1 (part) |
| C2 | Privacy and Terms say "Last Updated: November 1, 2025". They do not name how we send email (our own server), and they predate escrow through IntaSend. | `grep -i "last updated" frontend/src/pages/{Privacy,Terms}.tsx` | degrades (compliance) | director (wording) + code | **Drafted:** `docs/legal/privacy-terms-revision-draft-2026-12.md` lists measured processors and proposed wording. The director approves; the pages are unchanged until then. | PR 3 |
| C6 | Production never builds Mongoose indexes at boot: `autoIndex` is development-only and `createIndexes()` only `require`s the models. Indexes exist only where someone ran `npm run indexes` or made them by hand. | `backend/src/config/db.js:18,49-68` | degrades (slow queries; TTLs never expire) | code | Open. The mail log (PR mail-ops) builds its own indexes, including the 180-day TTL. Compare `db.<c>.getIndexes()` in production with the schemas before changing the rest. | — |
| C7 | `/etc/sudoers.d/appuser` lets the web app's user run `certbot` as root with **any arguments**. Certbot runs hook commands (`--deploy-hook`, `--pre-hook`), so code execution as `appuser` (for example through a compromised backend dependency) becomes root. Measured 2026-12-09. | box: `/etc/sudoers.d/appuser` | security | director | Open. Not touched by this work. Decide whether the app needs certbot at all (renewals run from the system timer as root); if not, remove that line after `visudo -c`. | — |
| C8 | Mailbox admin needs its root helper on the box. Until it is installed, **Mail → Mailboxes** says "not switched on yet" and nothing changes. | `scripts/mail/` | feature off | director | Open. Install per `scripts/mail/README.md` (stage → verify → move, ementech checks before and after) once approved. | — |
| C3 | SEO site: links and canonical host are `https://dumuwaks.co.ke`; the one `ementech.co.ke` reference is the parent-company link. | `grep -rnoE "https?://[a-z.]*dumuwaks[a-z.]*" seo` | — | — | No gap. | — |
| C4 | PWA: the Workbox runtime-caching rules target `https://api.dumuwaks.co.ke/...`, a host that does not exist, so they never match. A hand-written `public/sw.js` also exists next to the generated one. No auth page is cached as HTML: navigation is the SPA shell. | `frontend/vite.config.ts` `urlPattern`; `frontend/public/sw.js`; build output `dist/sw.js` | cosmetic | code | Open. Not a broken-auth risk. | — |
| C5 | Backend tests share one Mongo database across parallel Jest workers; leftover rows from an interrupted run broke a new test locally. | `backend/tests/utils/dbHandler.js` (one `TEST_DB_URI`) | cosmetic | code | Open. New tests clear their collection before each case. | — |

## Journey walks (PR 3, measured 2026-12-08)

Playwright + axe-core (WCAG 2 A/AA, serious and critical) against a local stack (this branch, its
own local database), at 360×740 and 1280×800: guest (home, how-it-works, FAQ, register ×2, login,
forgot password, 404), customer (dashboard, find technicians, booking flow, `/booking/create`,
bookings, messages, settings, support), technician (dashboard, bookings, settings, messages) and
support (support desk, WhatsApp desk, messages, bookings): 24 pages × 2 widths.

| | Before | After |
|---|---|---|
| Axe serious/critical | 20 page visits with hits: button-name, color-contrast, label, select-name, link-in-text-block, scrollable-region-focusable | **0 of 48** |
| API responses ≥ 400 | 0 | 0 |
| Horizontal overflow at 360 | 0 | 0 |
| `/booking/create` | a second, deprecated form | redirects to `/booking-flow` |
| Console errors | none from the app; only web-font downloads cut off when the walk navigates away | same |

Night-only: the app has no light theme (`contexts/ThemeContext.tsx`: `type Theme = 'dark'`), so
screenshots are dark only, plus one with reduced motion. They are in `docs/design/screens/pr3/`.
Not walked: verify-email with a real emailed link (needs PR 1 deployed and DNS), and paying
(P15).

## Route-table diff (2026-12-08)

`python3 apidiff.py` over `backend/src/server.js` mounts and `frontend/src/**` axios calls: 28 mounted
route files, 302 routes, 179 distinct frontend calls, **27 with no mounted route** (P3–P7).
Unmounted route files: `diagnostic.routes`, `dumubot.routes`, `portfolio.routes`, `public.routes`
(`adminStats.routes` is mounted inside `admin.routes` at `/stats`).

## Notifications the app can send

| Channel | Message | Trigger | Works today? |
|---|---|---|---|
| Email | Verify your email | Register; resend (banner, verify page) | After M1/M5: yes. Before: no (535). |
| Email | Reset your password | `POST /auth/forgot-password` | After M1/M5 + PR 1: yes. Before: no (A1). |
| Email | Your password was changed | Successful reset | New in PR 1. |
| Email | Welcome (customer / technician next steps) | Email verified | New in PR 1. |
| Email | Completion reminder | `jobs/completionEscalation.job.js` | Plain text; needs M1/M5. No bookings yet. |
| Email | Booking confirmed / new job / payment receipt | none | No: not wired (M10). |
| Email | Campaigns: `account-works`, `fundi-january`, `customer-launch` | By hand: `scripts/send-campaign.js` | Built, never sent. Needs M1/M5 and the director's OK. See [EMAIL_CAMPAIGNS.md](EMAIL_CAMPAIGNS.md). |
| SMS | Payout destination OTP | `services/payments/payoutDestination.service.js` | Not measured (Africa's Talking). |
| Push | FCM multicast | `services/notification.service.js` | Not measured (Firebase). |
| WhatsApp | Booking/payment mirrors | `notification.service` → Evolution | No: gateway unpaired (P9). |

## DNS records for the director

At host-ww.net, zone `dumuwaks.co.ke`. Nothing sends as `@dumuwaks.co.ke` from the app until
SPF, DKIM and DMARC pass at an external inbox.

| Type | Name | Value |
|---|---|---|
| MX | `@` | `10 mail.ementech.co.ke.` (**replaces** `0 dumuwaks.co.ke.`) |
| TXT | `@` | `v=spf1 mx ip4:69.164.244.165 -all` |
| TXT | `mail._domainkey` | `v=DKIM1; h=sha256; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAnszVl9tA9y+mrhLiKt5XUMOr5oj3Y4QiERw5dtYQmdyUFUNWvGWcN0jd+WIZe39iieL5zneB6aYj0I26oCYA4ZiFZ9ysx+LRRCzXsw1mSZF7IsiAUTC8sswfcOT4zUPE74nA2ShcGZOMnpc+Sr57PXTru422efWxD6cGH5IF52HLuiDhl/4mc4zVL5dKU9UHJaAVeymb83HzJLdbT/vCxCCmMIwcZDs1zdFH+rC5baOm8KnXoksksa1cGuwH0UlS7Fi2xGAEwNp+TNkPbRCzEhra3Z+cjFrrnk7lB61LuhGHIl+o4EvjFDvuaEGnkM+QifIIpGe6oF5rr8ysOqrEAQIDAQAB` |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@dumuwaks.co.ke; adkim=s; aspf=s` (move to `p=quarantine` after 14 clean days) |

The DKIM value is longer than 255 characters. If the host-ww.net form refuses it, enter it as two
quoted strings split anywhere inside `p=`. The public key is in
`/etc/opendkim/keys/dumuwaks.co.ke/mail.txt` on the box.

**Why change the MX if inbound already works?** `dumuwaks.co.ke` is the website's A record. Mail
then depends on the web host's address. If the site ever moves behind a CDN or to another server,
mail would break silently. `mail.ementech.co.ke` also matches the mail server's TLS certificate
and PTR.

**Verify after the change:**

```
dig +short MX dumuwaks.co.ke @ns1.host-ww.net
dig +short MX dumuwaks.co.ke @1.1.1.1
dig +short TXT dumuwaks.co.ke @1.1.1.1
dig +short TXT mail._domainkey.dumuwaks.co.ke @1.1.1.1
dig +short TXT _dmarc.dumuwaks.co.ke @1.1.1.1
```

Then send to an external inbox the director names and read `Authentication-Results`. It must
show `spf=pass`, `dkim=pass` and `dmarc=pass` before the staged env goes live.
