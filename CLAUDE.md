# CLAUDE.md

## Build & Run

### Backend (`cd backend`) — Node.js/Express, CommonJS
```
npm run dev          # nodemon, port 5000
npm test             # jest --detectOpenHandles
npx jest -- <file>   # single test
npm run seed:pricing # seed pricing data
npm run seed         # seed general data
npm run indexes      # create DB indexes
```

### Frontend (`cd frontend`) — React 18 + TypeScript + Vite
```
npm run dev          # Vite, port 5173
npm run build        # tsc + vite build
npm run type-check   # tsc --noEmit
npm run lint
npm test             # vitest run
npx vitest run <path>  # single test
```

### SEO (`cd seo`) — Next.js 14, not deployed
```
npm run dev          # port 3000
npm run build && npm start
```

## Architecture

Monorepo: `backend/` + `frontend/` + `seo/`

### Backend

**Request flow:** Request → Global middleware (helmet, cors, compression, mongoSanitize, rateLimit) → Route → Route-level middleware (protect, authorize, validation) → Controller → Service → Model → Response

**API:** All routes at `/api/v1/`. Health check at `/health`.

**Response format:** `{ success, message, data? }`. Lists add `{ count, total, page, pages }`. Validation errors: `{ errors: [{ field, message, value }] }`.

**Auth chain** (`middleware/auth.js`):
- `protect` — JWT from `Authorization: Bearer <token>`, sets `req.user`
- `authorize(...roles)` — roles: `customer`, `technician`, `corporate`, `support`, `admin`
- `optionalAuth` — sets user if token present, doesn't require it

**Route pattern:**
```javascript
router.post('/path', protect, authorize('customer'), [body('field').notEmpty(), validate], controllerFn);
```

**Controllers** split by feature concern — e.g., booking: `booking.base`, `booking.status`, `booking.completion`, `booking.payment`, `booking.offer`, `booking.misc`.

**Service layer** (`services/`) handles business logic. Controllers call services, not models directly.

**Booking FSM:** `pending → matching → assigned → accepted → en_route → arrived → in_progress → paused → completed → verified → payment_pending → paid`. Also: `disputed`, `refunded`, `cancelled`.

**Payments** (`services/payments/`, `docs/PAYMENTS.md`): now `manual_mpesa` (deposit then balance to our own Till/Paybill, staff confirm codes at `/payments-desk`, admin sends payouts; switched off until `MANUAL_MPESA_ENABLED` and a checked number; Daraja STK prompt into the same rows behind `DARAJA_STK_ENABLED` (`stk.service.js`: the status query decides, unclear money goes to staff review, never re-sent); wording from `paymentWording.json`, never promise escrow while manual). Later IntaSend: Full price held in an escrow wallet; append-only `LedgerEntry`; `Payout` state machine (initiated before sending, unknown outcomes go to review, never auto-resent); webhooks only trigger a re-read from IntaSend; jobs in `jobs/payments.jobs.js` (instance 0 + Mongo lock). With IntaSend live, every booking is escrow (`paymentProvider` defaults to `intasend` once configured): technician accepts → customer pays full price → held → released; the legacy 20% fee path remains only for old records.

**Staff tools** (support and admin, one login): `/people` (people desk: find, edit, note, email, make accounts for customers and providers; `services/people.service.js`, every change in `AdminAudit` with field names only), `/mail` Inbox (the @dumuwaks.co.ke mailboxes through the root helper `dw-mailbox`, `scripts/mail/README.md`; admin all, support support@ + own). Providers choose what they are called (`providerTitle`: technician, fundi, service provider, pro, or their own); everyone chooses contact channels (`contactChannels`). Public cards carry town and county only.

**Backups** (`docs/BACKUPS.md`): nightly `mongodump | age` on baitech-vps (`/usr/local/sbin/dw-db-backup`, 14 daily + 8 weekly in `/var/backups/dumuwaks-db`), weekly copy pulled to the director's PC; the private key is on the PC only. The Atlas database is named `ementech` for historical reasons.

**Reports** (`docs/REPORTS.md`): misconduct reports; suspend/ban in one Mongo transaction with `AdminAudit` (tests need a replica set); never reveal the reporter to the person reported.

**WhatsApp** (`services/whatsapp/`, `docs/WHATSAPP.md`): Evolution API gateway; inbound bot → `WhatsAppRequest` desk inbox; `notification.service` mirrors booking/payment notifications to WhatsApp. The assistant in the ementech backend uses `/api/v1/bot/*` (`X-Bot-Key`, read-only except filing a problem as a support ticket); booking links `/booking-flow?category=&technician=&area=&src=wa` fill the form, never submit it.

**Fees** (`config/fees.js`): Platform 7.5% (+16% VAT on it) from the technician's share, tiered cancellation (0-75%), escrow auto-release 3 days after completion, auto-refund 14 days, dispute hold 7 days.

### Frontend

**State:** Redux Toolkit, 16 slices in `store/slices/`. Typed hooks: `useAppDispatch`, `useAppSelector`. Auth hydrated from localStorage (`dumuwaks_` prefix).

**API layer:** Shared axios instance (`lib/axios.ts`) with interceptors for auth token injection and 401 handling. Services → Redux thunks.

**Path alias:** `@/*` → `./src/*`

**Components:** Feature-based: `booking/`, `bookings/`, `admin/`, `matching/`, `payment/`, `profile/`, `social/`, `ui/` (atoms), `common/` (utilities).

**Design system:** Night-only, Emen order — see `docs/design/DESIGN_SYSTEM.md`. Tokens in `styles/tokens.css` mirrored in `tailwind.config.js`: `surface-*`, `line`, `ink*`, `lumen` (only action colour, text on it is `on-lumen`), `circuit` (live state), `ok/warn/fault`. Archivo / IBM Plex Sans / IBM Plex Mono (numbers always mono). Square radii, no blur/glow/gradients. Brand config (domain, WhatsApp number) in `config/brand.ts`.

**Testing:** Vitest + RTL. `test/setup.tsx` provides `renderWithProviders()`, mock factories, mocks for localStorage/axios/socket.io.

**Real-time:** Socket.IO via `useSocket()` hook.

### SEO

Not deployed (checked 25 Dec 2026): nginx serves the React SPA to everyone, bots included; `robots.txt` and the sitemap come from the SPA's `public/`. The app here (SSR pages, JSON-LD) is on Next 14.2.35, whose open advisories need Next 16 + React 19 — upgrade it before deploying it. Port 3000 on the VPS belongs to another site.

## Conventions

- **Commits:** Conventional Commits (`feat:`, `fix:`, `docs:`)
- **Branches:** `feature/*`, `bugfix/*`, `hotfix/*`
- **Main branch:** `master` — push triggers auto-deploy via `.github/workflows/deploy-vps.yml`
