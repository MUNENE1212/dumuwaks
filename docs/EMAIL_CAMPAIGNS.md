# Email campaigns

> **Doc status: CURRENT** (2026-12-21). Nothing has been sent. Sending waits for the DNS records in
> [`GAPS.md`](GAPS.md#dns-records-for-the-director) and the director's written OK on a proof.

## Two kinds of mail

| Kind | What | Who gets it |
|---|---|---|
| `service` | About the person's own account. No offers. | Every active customer and technician |
| `marketing` | Anything promotional | Only people who opted in, at an address that is proven to be theirs |

The sender (`services/email/campaignSender.js`) checks consent again just before each mail. No flag
overrides it.

| Campaign | Kind | Audience |
|---|---|---|
| `account-works` | service | Customers and technicians, verified or not (4 versions) |
| `fundi-january` | marketing | Technicians |
| `customer-launch` | marketing | Customers. Refuses unless `CUSTOMER_LAUNCH=true` |

## Consent

- The switch is `notificationPreferences.email.marketing`. `emailMarketingConsent` records when and
  where it was given or withdrawn. Only `services/email/consent.js` writes them.
- People choose at sign-up (unticked box), in Settings, or from the link in any campaign mail.
- `GET /api/v1/email/preferences/:token` shows the choice and changes nothing, because mail scanners
  open links. `POST` saves it. A mail app's one-click unsubscribe always opts out.
- Links are signed with `EMAIL_PREFS_SECRET`, or `JWT_SECRET` when that is empty. Changing the secret
  breaks unsubscribe links in mail already sent, so set `EMAIL_PREFS_SECRET` before the first send.

## Sending

Run on the server, in `backend/`:

```
node src/scripts/send-campaign.js                                   # counts only; sends nothing
node src/scripts/send-campaign.js --proof <address>                 # every version to one inbox
node src/scripts/send-campaign.js --apply --campaign account-works --limit 5
```

- `--proof` and `--apply` refuse unless SPF, DKIM and DMARC resolve and the mail login works.
- One mail every 20 seconds, 40 a day, 08:00-18:00 Kenyan time, shared by every run.
- It stops after 3 failures in a row.
- Nobody gets a campaign twice: a unique `campaign + user` row is written before each send.

| Result | Meaning | Sent again? |
|---|---|---|
| `sent` | The mail server took it | No |
| `refused` | The server said no, or we never reached it | Only with `--retry-refused` |
| `unknown` | The connection broke part-way; it may have arrived | No |
| `claimed` | The run was killed during a send | No |

## Before the first send

1. DNS passes at `1.1.1.1` and at `ns1.host-ww.net`.
2. The staged mail settings are live and `/health` says `mail: ok`.
3. The director receives the proof and the headers show `spf=pass`, `dkim=pass`, `dmarc=pass`.
   The DKIM signature should also cover `List-Unsubscribe` and `List-Unsubscribe-Post`.
4. The director approves in writing. Then `--limit 5`, check for bounces, then the rest.
