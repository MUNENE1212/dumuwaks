# ID checks

A technician sends three photos (front, back, face) from `/join` or their dashboard. Support or an
admin compares them in **Technicians** (`/technician-desk`) and approves, or sends them back with a
reason the technician reads. Approving is what shows the "ID checked" badge (`kyc.verified`).

- **Where the photos are:** `KYC_DIR` on our own server, each file encrypted (AES-256-GCM, key derived
  from `ENCRYPTION_KEY`). Never on Cloudinary, never at a public address. If `KYC_DIR` is empty in
  production, technicians cannot send photos.
- **Who can open them:** support and admins. Each link is made for one person, needs their login and
  lasts 5 minutes. The first time each person opens a check is recorded.
- **How long:** deleted 30 days after the decision, or when the account is closed. A job runs at 03:30.
  The record (who decided, when, why) stays. To change it: `IdCheck.KEEP_DAYS`.
- **Changing `ENCRYPTION_KEY`** makes the stored photos unreadable. Decide the waiting ones first.
- **Backups:** leave `KYC_DIR` out, or deleted photos live on in them.
- A checked technician cannot change their own name; an admin can.

Launch counts: `GET /api/v1/admin/launch-readiness`. What each technician is missing:
`GET /api/v1/admin/launch-list`. Both are for support and admins.
