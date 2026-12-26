# dw-mailctl: mailbox control for @dumuwaks.co.ke

The site's **Mail → Mailboxes** tab (admin only) changes the mail server through
one root helper, `/usr/local/sbin/dw-mailctl`. The backend runs as `appuser`;
one sudoers rule lets it run that helper and nothing else.

| File | Installed as |
|---|---|
| `dw-mailctl` | `/usr/local/sbin/dw-mailctl` root:root 0755 |
| `sudoers.d-dw-mailctl` | `/etc/sudoers.d/dw-mailctl` root:root 0440 |

## What it can and cannot do

| Verb | Effect |
|---|---|
| `list`, `queue` | Read only. |
| `add-mailbox <name>` | Maildir, `virtual_mailboxes`, `sender_login`, Dovecot passwd line. Password on stdin. |
| `set-password <name>` | New hash in the passwd line. Refused for `noreply`: the platform logs in as it, so change it on the box together with the env. |
| `disable` / `enable <name>` | `nologin` in Dovecot (IMAP and SMTP login refused, "Mailbox_disabled") and out of `sender_login`. Mail is still delivered and kept. Refused for `noreply`, `support`, `admin`. |
| `add-alias <name> <targets>` | Forward to 1–10 of **our own** mailboxes. Never an outside address. |
| `remove-alias <name>` | Refused for `postmaster` and `abuse` (RFC 2142). |

It cannot delete a mailbox or any mail, and it cannot touch another domain:
`/etc/dovecot/passwd` is shared with ementech.co.ke, and the helper refuses to
write it if any non-dumuwaks line would differ by one byte. Every change is
locked (flock), backed up to `/var/backups/dw-mailctl/<UTC>/` (newest 30
kept), written to a temp file, checked (`postmap -q` on the new map), then
renamed into place. Each change is logged to syslog as `dw-mailctl` (who,
what, result; never a password) and, from the site, to `MailAdminAudit`.

Dovecot notices a passwd-file change by its mtime in whole seconds: a second
change within the same second shows up about a second later (measured).

## Tests

```
cd scripts/mail/test
docker build -t dw-mailctl-test .
docker run --rm -v "$PWD/..":/m:ro -w /m/test dw-mailctl-test python3 -m unittest -v test_dw_mailctl
docker run --rm -v "$PWD/..":/m:ro dw-mailctl-test bash /m/test/sudo_path_test.sh
```

Real Postfix and Dovecot 2.3 (as on the box), logins checked over real IMAP,
ementech fixture lines checked byte for byte after every test; the second
script proves the sudo path as `appuser` and that nothing else is allowed.

## Install on the box (director's approval first)

Run as root. Nothing below restarts Postfix or Dovecot.

```bash
set -euo pipefail
TS=$(date -u +%Y%m%dT%H%M%SZ); B=/root/mail-backup-$TS; mkdir -p "$B"
cp -a /etc/postfix/virtual_mailboxes* /etc/postfix/virtual_aliases* /etc/postfix/sender_login* /etc/dovecot/passwd "$B"/
[ -e /etc/sudoers.d/dw-mailctl ] && cp -a /etc/sudoers.d/dw-mailctl "$B"/

# before: ementech mail is healthy
postfix check && doveconf -n >/dev/null && echo "before: ok"
# ...and send one test message to an ementech mailbox (runbook docs/runbooks/mail.md)

# stage
install -o root -g root -m 0755 dw-mailctl /usr/local/sbin/.dw-mailctl.new
install -o root -g root -m 0440 sudoers.d-dw-mailctl /etc/sudoers.d/.dw-mailctl.new
visudo -cf /etc/sudoers.d/.dw-mailctl.new
/usr/local/sbin/.dw-mailctl.new list | python3 -m json.tool | head -30   # read-only

# move (sudo ignores files whose names contain a '.', so the staged rule was inert)
mv /usr/local/sbin/.dw-mailctl.new /usr/local/sbin/dw-mailctl
mv /etc/sudoers.d/.dw-mailctl.new /etc/sudoers.d/dw-mailctl
visudo -c

# verify as the app user, read-only
sudo -u appuser sudo -n /usr/local/sbin/dw-mailctl list | head -c 300; echo
sudo -u appuser sudo -n /usr/local/sbin/dw-mailctl queue

# after: nothing changed, ementech still healthy
for f in virtual_mailboxes virtual_aliases sender_login; do cmp /etc/postfix/$f "$B/$f"; done
cmp /etc/dovecot/passwd "$B/passwd"
postfix check && doveconf -n >/dev/null && echo "after: ok"
# ...and the same ementech test message again
```

**Roll back:** `rm /etc/sudoers.d/dw-mailctl /usr/local/sbin/dw-mailctl`.
The site then shows "Mailbox control is not installed on the mail server yet"
and nothing else changes. To undo a change made through it, copy the files
back from `/var/backups/dw-mailctl/<UTC>/` and `postmap` the maps.

---

# dw-mailbox: the inbox in the staff dashboard

**Mail → Inbox** lets support and admin read and answer the @dumuwaks.co.ke
mailboxes on their own login. A second root helper,
`/usr/local/sbin/dw-mailbox`, does it; it is separate from `dw-mailctl` so
reading mail never waits on a settings change.

| File | Installed as |
|---|---|
| `dw-mailbox` | `/usr/local/sbin/dw-mailbox` root:root 0755 |
| `sudoers.d-dw-mailbox` | `/etc/sudoers.d/dw-mailbox` root:root 0440 |

| Verb | Effect |
|---|---|
| `folders`, `list`, `read`, `attachment` | Read only (`doveadm fetch` does not mark mail read). |
| `flag <seen/unseen/flagged/unflagged>` | Sets one flag. |
| `move <INBOX/Archives/Junk/Trash>` | Moves one message. It has no delete or expunge. |
| `send` | Builds the message itself from JSON on stdin (From is always the mailbox; one-line subject; plain addresses; at most 20), hands it to `/usr/sbin/sendmail -f <mailbox>` (the DKIM milter signs it), and saves a copy to Sent. Refused for `noreply`. |

It opens only addresses listed in `virtual_mailboxes` for this domain, never
an alias or ementech.co.ke. HTML mail is turned into text by the helper, so
no mail markup reaches the dashboard; attachments are downloads only. Who may
open which mailbox is decided by the backend (`services/mail/inbox.js`):
admin every mailbox, support `support@` plus their own when their login
is @dumuwaks.co.ke. Sends, moves and tickets go to `AdminAudit` (mailbox and
counts, never addresses or text); flag, move and send go to syslog as
`dw-mailbox`.

Tests (same image as above):

```
docker run --rm -v "$PWD/..":/m:ro -w /m/test dw-mailctl-test python3 -m unittest -v test_dw_mailbox
docker run --rm -v "$PWD/..":/m:ro dw-mailctl-test bash /m/test/sudo_path_mailbox_test.sh
```

## Install on the box

As root. Nothing restarts Postfix or Dovecot, and no settings file changes.

Releases on the box hold only `backend/` and `frontend/`, so copy the two
files from the merged commit (`git show <sha>:scripts/mail/dw-mailbox`) to
the box and compare `sha256sum` with your copy first.

```bash
set -euo pipefail
cd /tmp                                        # where you copied the two files
install -o root -g root -m 0755 dw-mailbox /usr/local/sbin/.dw-mailbox.new
install -o root -g root -m 0440 sudoers.d-dw-mailbox /etc/sudoers.d/.dw-mailbox.new
visudo -cf /etc/sudoers.d/.dw-mailbox.new
/usr/local/sbin/.dw-mailbox.new folders support                 # read-only
mv /usr/local/sbin/.dw-mailbox.new /usr/local/sbin/dw-mailbox
mv /etc/sudoers.d/.dw-mailbox.new /etc/sudoers.d/dw-mailbox
visudo -c
sudo -u appuser sudo -n /usr/local/sbin/dw-mailbox folders support
rm -f /tmp/dw-mailbox /tmp/sudoers.d-dw-mailbox
```

Installed 26 Dec 2026 (sha256 `afd1fc51…02169d`, release 38b51e1); a test
reply from support@ arrived signed `d=dumuwaks.co.ke` with its copy in Sent.

Then send one reply from the dashboard to a mailbox you own and check its
`DKIM-Signature: ... d=dumuwaks.co.ke` header.

**Roll back:** `rm /etc/sudoers.d/dw-mailbox /usr/local/sbin/dw-mailbox`.
The Inbox tab then says it is not installed; mail itself is untouched.
