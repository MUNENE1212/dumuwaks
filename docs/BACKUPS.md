# Database backups

DumuWaks keeps everything that matters in one MongoDB Atlas database: the one
named in `MONGODB_URI` in `/var/www/dumuwaks/shared/backend.env`. For
historical reasons that database is called `ementech`. Do not rename it; the
backup follows whatever name the app uses.

## What runs

| Where | When | What | Kept |
| --- | --- | --- | --- |
| baitech-vps | 01:23 every night (`/etc/cron.d/dw-db-backup`) | `/usr/local/sbin/dw-db-backup` (= `scripts/backup/dw-db-backup.sh`) dumps the database, encrypts it, saves it in `/var/backups/dumuwaks-db/daily/` | 14 days |
| baitech-vps | Sundays, or when no weekly copy is under 6 days old | the night's file is also kept in `weekly/` | 8 weeks |
| Director's PC | 10:30 daily and 10 minutes after start-up (crontab) | `~/.local/bin/dw-backup-pull` (= `scripts/backup/pull-to-pc.sh`) copies the newest weekly file to `~/Backups/dumuwaks-db/`, only if the newest one there is over 6 days old | 8 files |

Atlas's own snapshots, if the plan has them, are extra; this does not depend
on them.

## Encryption

The dump never touches disk unencrypted: `mongodump | age -R <public key>`.

- Public key: `/etc/dumuwaks-backup/recipient.txt` on the VPS.
- **Private key: only on the director's PC**, `~/.config/dumuwaks-backup/age.key`
  (600). It is not on the VPS, so someone who breaks into the VPS cannot read
  the backups.
- **Keep a second copy of the private key** offline (password manager or
  printed and locked away). Without it no backup can be opened. With it,
  anyone can open them.
- The key was made with `age-keygen`; to change it, make a new pair, replace
  the public key on the VPS, and keep the old private key until its last
  backup has expired (8 weeks).

`age` on the PC is in `~/.local/bin` (copied from the VPS's Ubuntu package,
same checksum). `sudo apt install age` gives the same.

## Checking it

- On the VPS: `cat /var/backups/dumuwaks-db/last.json` (time, file, size, counts)
  and `/var/log/dw-db-backup.log`. A failed night sends a Telegram alert
  through the VPS monitoring helper and writes `"ok": false`.
- On the PC: `~/Backups/dumuwaks-db/pull.log`.

## Restore drill (do it monthly, and after any change here)

On the PC, against a throwaway local Mongo (for example the test container
`dw-launch-mongo` on 27399):

```
scripts/backup/restore-drill.sh ~/Backups/dumuwaks-db/<file>.age mongodb://127.0.0.1:27399
```

It decrypts, restores into `dw_drill_<time>`, prints the number of collections
and users, and drops the copy. It refuses any server that is not local.

First drill, 27 Dec 2026: 62 collections, 42 users, same as live.

## Restoring for real

Only with the director, after deciding what was lost and since when.

1. Stop writes: `pm2 stop dumuwaks-backend` on the VPS (the site shows the
   maintenance page).
2. On the PC, decrypt the chosen file: `age -d -i ~/.config/dumuwaks-backup/age.key <file>.age > dw.archive.gz`
   (this file is unencrypted personal data: keep it on the PC and delete it
   with `shred -u` afterwards).
3. Restore **into a new database first**, check it, then point the app at it
   or copy back, never `--drop` over the live database blind:
   `mongorestore --uri '<atlas uri without a database>' --archive=dw.archive.gz --gzip --nsFrom 'ementech.$coll$' --nsTo 'dumuwaks_restore_<date>.$coll$'`
4. Check counts (users, bookings, payments) against what you expect, then
   change `MONGODB_URI`'s database to the restored one in `backend.env` and
   `pm2 reload dumuwaks-backend --update-env`.
5. Record what was restored, from which night, and what was lost, in the
   admin audit notes.
