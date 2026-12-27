# WhatsApp channel

> **2026-12-22: one number for every Emen service, inbound only.** DumuWaks
> has no WhatsApp number of its own. Customers and technicians write to the
> Emen line, **0799 954 672**, whose assistant (ementech backend, `dumuwaks`
> context) answers for DumuWaks:
>
> - **Links carry context.** Every link on the site opens the chat with words a
>   person can read and a reference the line routes on before anything else:
>   `DumuWaks: I need a fundi (ref DW-BOOK-HOME)`. Grammar in
>   `frontend/src/config/brand.ts` (`whatsappIntentLink`), shared with ementech
>   `backend/src/services/lineRefs.js`. Old bare keywords (`BOOK`, `STATUS`,
>   `JOIN`, `HELP`) on printed QR codes still work.
> - **Requests land here.** A fundi request or a technician who wants to join is
>   filed through `POST /api/v1/bot/requests` as a `WhatsAppRequest`
>   (`source.channel: 'wa-0799'`, with the link's ref and page) and shows in the
>   WhatsApp Desk. Staff call the person, or answer in the Emen Inbox, which is
>   where the chat is. The Desk does not send on WhatsApp and cannot link a phone.
> - **Updates go through the line.** `notifier.service.js` hands booking and
>   payment updates to ementech `POST /api/outbound/updates` with a service
>   token (`EMEN_LINE_TOKEN`, scope `updates:send` only). The line sends only to
>   people who have written to 0799, never after STOP, not 20:00-08:00 (except
>   "on the way" / "arrived"), at most 8 a day. A refusal is recorded as
>   `deliveryStatus.whatsapp.skipped`, not a failure: the app and email still
>   have it. **No marketing ever goes on WhatsApp.**
> - `GET /api/v1/bot/people?phone=` tells the line whether a number is a
>   DumuWaks user (role and ID check only), so one person stays one person.
>
> The rest of this page describes the original design with its own number and
> keyword bot (`dumuwaks-evolution`, :8083). That gateway was never paired and
> is retired; the code stays for reference. Set `WHATSAPP_ENABLED=false`.

Customers book, check status and reach a person on WhatsApp; the platform sends
booking and M-Pesa updates to the same chat. Free to run: self-hosted
[Evolution API v2](https://doc.evolution-api.com) linked to one WhatsApp number
(Baileys / "Linked devices"), the same stack Emen already runs in `baitech-infra/`.

```
Customer's WhatsApp ─▶ Dumuwaks number (phone, linked device)
                          │
            Evolution API (docker, 127.0.0.1:8083)   baitech-infra/dumuwaks-evolution
                          │  POST http://host.docker.internal:5000/api/v1/whatsapp/webhook/<secret>
                          ▼
            dumuwaks-backend (PM2, :5000)
              ├─ bot.service      conversation → WhatsAppRequest (support inbox)
              ├─ notifier.service every booking/payment Notification → WhatsApp
              └─ /whatsapp-desk   support/admin: link phone (QR), inbox, reply
```

## Why Evolution and not OpenClaw

OpenClaw is the director's internal PA: its WhatsApp channel is allowlisted and
every `/hooks/agent` call runs a full LLM turn that the gateway serialises
(`baitech-infra/CLAUDE.md` records an 89 s lane wait). Customer traffic would
queue behind the director's work and cost a model call per message. Evolution is
a plain gateway: the Dumuwaks bot is deterministic code, costs nothing per
message, and stays up when an LLM provider does not.

The Ementech CRM instance (`evolution-api/`, :8080) posts **every** event to the
Ementech backend through its global webhook, so Dumuwaks gets its own isolated
instance (like `ardalink-evolution/`), with no global webhook.

## Set up (once, on the VPS)

1. **Gateway**
   ```bash
   cd /opt/baitech-infra/dumuwaks-evolution
   cp .env.example .env    # set DUMUWAKS_EVOLUTION_POSTGRES_PASSWORD and AUTHENTICATION_API_KEY
   docker compose up -d
   curl -s http://127.0.0.1:8083/ | head -c 120   # "Welcome to the Evolution API"
   ```
2. **Backend env** (`/var/www/dumuwaks/shared/backend.env`):
   ```
   WHATSAPP_ENABLED=true
   EVOLUTION_API_URL=http://127.0.0.1:8083
   EVOLUTION_API_KEY=         # same value as AUTHENTICATION_API_KEY in step 1
   EVOLUTION_INSTANCE=dumuwaks
   WHATSAPP_WEBHOOK_SECRET=<openssl rand -hex 24>
   WHATSAPP_WEBHOOK_BASE_URL=http://host.docker.internal:5000
   SITE_URL=https://dumuwaks.co.ke
   ```
   `pm2 reload dumuwaks-backend --update-env`. The container reaches the host on
   the docker bridge; if `ufw` is on, allow it: `ufw allow in on docker0 to any port 5000`.
3. **Link the phone**: sign in as admin → **WhatsApp** (`/whatsapp-desk`) →
   **Link phone** → on the Dumuwaks phone, *Settings → Linked devices → Link a device*
   and scan. The chip turns **Linked**. Linking also sets the instance webhook.
4. **Frontend**: set `VITE_WHATSAPP_NUMBER=2547XXXXXXXX` in
   `/var/www/dumuwaks/shared/.env.frontend` so every "WhatsApp" button opens the
   linked number (default: the company line `254799954672`).

Smoke test: message the number `hi` → menu; `2` → status.

## What the bot does

| Send | Result |
|---|---|
| `hi`, `MENU` | Menu: 1 Book · 2 Status · 3 Person · 4 Join |
| `BOOK` / `1` | Category → description (photo ok) → location pin or text → when → **request WR-YYMMDD-NNNN** in the desk |
| `STATUS` / `2` | Up to 3 active bookings for the account on this number, plus open requests |
| `HELP` / `3` | Opens a "wants a person" request; bot stays quiet 12 h (`MENU` resumes) |
| `JOIN` / `4` | Technician onboarding steps + register link; request in the desk |
| `STOP` / `START` | Turns WhatsApp updates off/on |
| free text naming a trade | "my sink is leaking" → skips to location |

Requests are turned into real bookings with the existing support tools
(`POST /support/create-customer`, `/support/create-booking`); once the booking
exists its updates reach the customer here automatically.

## Outbound updates

`notification.service.createNotification()` hands every stored notification to
`whatsapp/notifier.service.deliver()`. Sent: booking lifecycle (accepted, en
route, arrived, completed, counter-offers, completion requests) and payments
(received, failed, payout, refund). Not sent: social, marketing, chat messages
(opt-in). Skipped when the user sent STOP or switched it off in **Settings →
WhatsApp updates**. Failures never break the booking flow; they are recorded in
`Notification.deliveryStatus.whatsapp`.

## Campaigns (Outreach → Sent by WhatsApp)

Staff write a WhatsApp campaign in **Outreach** like an email, choose "Sent by
WhatsApp", and hand it to the 0799 line. DumuWaks chooses the group (providers,
customers, kind of work, place, steps still to do) and removes anyone who:

- switched WhatsApp off in their contact channels (`whatsapp_off`),
- has no usable Kenyan number, is staff, inactive, or is our own 0799 number,
- shares a number with someone already listed.

Only the number, first name, role (provider or customer) and whether the person
*explicitly* chose WhatsApp go to the line (`services/outreach/lineCampaigns.js`).
The line then applies its own rules and is the only one that sends
(ementech `services/productCampaigns.js`, `campaignRunner.js`):

- a person is reached only if they **chose WhatsApp** or **wrote to 0799 in the
  last 90 days**, never after STOP (sticky);
- the line can only deliver to people who have a chat with it (WhatsApp Web
  limits), so opted-in people who never wrote are left out as `no_chat_yet`.
  Settings and sign-up show "say hi to us on WhatsApp" when WhatsApp is chosen
  (link reference `DW-HI-…`);
- service notices only, `*DumuWaks*` on top, "Reply STOP…" at the end, links
  only to dumuwaks.co.ke, at most 1000 characters, `{first name}` only;
- 08:00–20:00 Kenyan time, 30–90 s apart, hourly and daily caps, at most one
  campaign message a person in 14 days, pauses itself when deliveries stop.

Starting needs the staff member's authenticator code. Pausing here pauses the
line. A WhatsApp campaign cannot be restarted once handed over (write a new
one). The runner copies the line's counts every minute; "sent" on the line
becomes "Sent" here.

Settings: `EMEN_LINE_CAMPAIGN_TOKEN` (scope `campaigns:send`, acts for the
director) and optionally `EMEN_LINE_CAMPAIGNS_URL`. While the token is empty the
screen says "not connected" and nothing is sent.

## Safety limits

- One send queue per process, ≥1.2 s apart (`WHATSAPP_SEND_INTERVAL_MS`).
- Sends fail fast when the phone is unlinked (state cached 60 s and updated by
  `connection.update` webhooks) instead of hanging the queue.
- Timeouts are never retried (the message may have gone out); only 429/5xx and
  refused connections are.
- Redelivered webhooks are deduplicated by message id.
- Messages go only to people who wrote first or hold an account. Linked-device
  WhatsApp is unofficial; bulk or cold messaging gets numbers banned. If volume
  grows past a few hundred conversations a day, move the same instance to
  Evolution's `WHATSAPP-BUSINESS` (Meta Cloud API) integration — the backend code
  does not change.

## API

| Route | Who |
|---|---|
| `POST /api/v1/whatsapp/webhook/:secret` | Evolution |
| `GET /api/v1/whatsapp/status` | support, admin |
| `GET /api/v1/whatsapp/requests?status=open&kind=booking` | support, admin |
| `PATCH /api/v1/whatsapp/requests/:id` `{status, assignToMe, booking, note}` | support, admin |
| `POST /api/v1/whatsapp/send` `{phone, text, requestId?}` | support, admin |
| `POST /api/v1/whatsapp/connect` `{number?}` → QR / pairing code | admin |
| `POST /api/v1/whatsapp/webhook-sync`, `/logout` | admin |

Tests: `backend/tests/whatsapp.test.js`, `backend/tests/whatsappEvolution.test.js`.


## The assistant's API (`/api/v1/bot/*`)

For the WhatsApp assistant on 0799 954 672, which runs in the ementech backend on the
same server. Code: `backend/src/routes/bot.routes.js`, `services/bot.service.js`.
Tests: `backend/tests/botApi.test.js`.

- Every route needs the header `X-Bot-Key`, compared in constant time with `BOT_API_KEY`
  (at least 32 characters, in both services' env files). No key set on the server: every
  route answers 404. Wrong or missing key: 401.
- 60 requests a minute in all. No CORS: it is mounted before the CORS middleware, so no
  browser can call it. Phone numbers are never logged.
- Responses never contain a phone number, surname, ID photo or exact location.

### `GET /api/v1/bot/technicians?category=<slug>&area=<town>` (or `&lat=&lng=`)

Up to 3 technicians who are active, **ID-checked**, available and have that trade, nearest
first, within 40 km. `rating` is `null` until someone has reviewed them. Real response:

```json
{
  "success": true,
  "message": "Technicians",
  "data": {
    "technicians": [
      {
        "id": "6b299e921eb1174aa0a6120d",
        "firstName": "Otieno",
        "trade": "Plumbing",
        "area": "Ruiru",
        "distanceKm": 1,
        "idChecked": true,
        "rating": null,
        "bookingLink": "https://dumuwaks.co.ke/booking-flow?category=plumbing&technician=6b299e921eb1174aa0a6120d&area=Ruiru&src=wa"
      }
    ],
    "area": "Ruiru",
    "trade": "Plumbing"
  }
}
```

Nobody found (`reason` is `none_in_trade` when nobody at all offers it, `none_in_area` when
nobody is near):

```json
{
  "success": true,
  "message": "Nobody found",
  "data": {
    "technicians": [],
    "reason": "none_in_area",
    "area": "Mombasa",
    "trade": "Plumbing"
  }
}
```

Unknown trade or area: `400` with the accepted values (`accepted.category` or `accepted.area`, shortened here):

```json
{
  "success": false,
  "code": "UNKNOWN_TRADE",
  "message": "Unknown trade",
  "accepted": {
    "category": [
      "electrical",
      "plumbing",
      "cctv-security",
      "networking-wifi",
      "…"
    ]
  }
}
```

### `GET /api/v1/bot/bookings/<bookingNumber>?phone=<07… | +2547… | 2547…>`

Only when the phone is the customer's or the technician's on that booking. A wrong phone and
an unknown booking get the **same** 404. 5 tries an hour per booking number, right or wrong.

```json
{
  "success": true,
  "message": "Booking",
  "data": {
    "bookingNumber": "BK2612009001",
    "status": "Accepted by the technician",
    "date": "2026-12-29",
    "trade": "Plumbing",
    "nextStep": "Open the booking to pay the deposit, so the technician can travel.",
    "link": "https://dumuwaks.co.ke/bookings/6b299e931eb1174aa0a6120e"
  }
}
```

```json
{
  "success": false,
  "code": "NOT_FOUND",
  "message": "No booking with that number for that phone"
}
```

### `POST /api/v1/bot/problems`

Body: `phone`, optional `bookingNumber`, `description` (20 to 2000 characters), `category`
(`booking | payment | complaint | technical | general | other`) and `idempotencyKey`
(8 to 100 characters, e.g. the WhatsApp message id). It makes a **support ticket**
(`source: whatsapp`), not a misconduct report: a WhatsApp number does not prove who someone
is. Staff can turn it into a report. The account and booking are linked only when the phone
matches them; a caller with no account is kept as a phone number for staff to call back.
`201` the first time, `200` with the same ticket for a repeat:

```json
{
  "success": true,
  "message": "Filed",
  "data": {
    "ticketNumber": "TKT-1797889684880-000001",
    "status": "open"
  }
}
```

### Booking links

`https://dumuwaks.co.ke/booking-flow?category=&service=&technician=&area=&src=wa`
(the `bookingLink` in a technician result is one). The app checks each value against real
data and ignores a bad one, then starts at the first step still missing: with a trade and a
technician, at step 3. Logged out, the person signs in or up and comes back with everything
still filled in. A link never carries a price, phone or name, and never submits anything.
Bookings made from it are stored with `src: 'wa'`, so they can be counted.
