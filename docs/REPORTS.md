# Misconduct reports

A customer or technician can report someone; staff review it and may suspend
or ban the account. Code: `backend/src/{models/Report,services/reports.service,routes/reports.routes}.js`.
Tests: `backend/tests/reports.test.js`. App: "Report …" on a technician's
profile and on a booking, `/my-reports`, staff queue `/reports-desk`.

## Rules

- Kinds: `fraud`, `unsafe_work`, `harassment`, `impersonation`, `quality`, `other`.
  Description 20 to 2000 characters. Up to 5 photos, uploaded through
  `POST /api/v1/reports/evidence` into `reports/<reporter id>/` on our own
  Cloudinary account; any other link is refused.
- One open report per reporter, person and kind: the unique partial index on
  `openKey` (set while `open` or `reviewing`). A repeat returns the open one with 200.
- You cannot report yourself. A booking or conversation given must be between you both.
- Moves: `open → reviewing → actioned | dismissed`. Closing needs a note (staff only).
- On `actioned`: `support` may suspend, only `admin` may ban. Nobody acts on
  staff accounts (use the Staff page) or on a report they are part of.
- Report, account and `AdminAudit` row change in **one transaction**. After it
  commits, the person's sockets are dropped and their tokens stop working; their
  open bookings are listed for staff to reassign. Nothing is cancelled for them.
- Staff get `report:new` with the id and kind only. The reporter is told when it
  closes, without staff names or notes. **The person reported is never told who
  reported them**, in any response, event, notification or email.

## Transactions need a replica set

Production is MongoDB Atlas (a replica set). Tests and CI start Mongo with
`--replSet rs0` and connect with `directConnection=true`; `reports.test.js`
refuses to run on a standalone server.

## Indexes

`autoIndex` is off in production: the `openKey` index is built at boot by
`config/db.js` `createIndexes()`.
