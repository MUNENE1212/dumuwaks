#!/bin/bash
# Nightly backup of the DumuWaks database (MongoDB Atlas), on baitech-vps.
# Installed as /usr/local/sbin/dw-db-backup, run by /etc/cron.d/dw-db-backup.
# See docs/BACKUPS.md.
#
#  - Dumps the database the app itself uses (the one named in MONGODB_URI in
#    the backend's env file), so it can never back up the wrong one.
#  - The dump is streamed straight into age, encrypted to the PUBLIC key in
#    /etc/dumuwaks-backup/recipient.txt. The private key is not on this server:
#    someone who breaks into the VPS cannot read the backups. Nothing is ever
#    written to disk unencrypted.
#  - Keeps 14 nightly copies, and every Sunday's copy for 8 weeks.
#  - Writes last.json (time, size, ok) for monitoring; alerts on Telegram when
#    a night fails. Never prints the connection string.
set -euo pipefail
umask 077

ENV_FILE=${DW_ENV_FILE:-/var/www/dumuwaks/shared/backend.env}
RECIPIENT=${DW_BACKUP_RECIPIENT:-/etc/dumuwaks-backup/recipient.txt}
DIR=${DW_BACKUP_DIR:-/var/backups/dumuwaks-db}
DAILY_DAYS=${DW_BACKUP_DAILY_DAYS:-14}
WEEKLY_DAYS=${DW_BACKUP_WEEKLY_DAYS:-56}
ALERT=/opt/baitech-infra/monitoring/telegram/send.sh

log() { echo "$(date -Is) $*"; }
fail() {
  log "FAILED: $*"
  printf '{"at":"%s","ok":false,"why":"%s"}\n' "$(date -Is)" "$*" > "$DIR/last.json" 2>/dev/null || true
  [ -x "$ALERT" ] && "$ALERT" message "DumuWaks database backup FAILED on $(hostname): $*" >/dev/null 2>&1 || true
  exit 1
}

mkdir -p "$DIR/daily" "$DIR/weekly"
chmod 700 "$DIR"

[ -r "$ENV_FILE" ] || fail "env file missing"
[ -s "$RECIPIENT" ] || fail "no public key at $RECIPIENT"
command -v mongodump >/dev/null || fail "mongodump not installed"
command -v age >/dev/null || fail "age not installed"

# The env line may have leading spaces or quotes: take the value as written.
URI=$(grep -E '^[[:space:]]*MONGODB_URI=' "$ENV_FILE" | tail -1 | sed -E 's/^[[:space:]]*MONGODB_URI=//; s/\r$//; s/^"(.*)"$/\1/; s/^'"'"'(.*)'"'"'$/\1/')
[ -n "$URI" ] || fail "MONGODB_URI not set"

# The URI goes in a private config file, not on the command line (ps shows arguments).
CONF=$(mktemp)
trap 'rm -f "$CONF" "${PART:-}"' EXIT
printf 'uri: "%s"\n' "$URI" > "$CONF"
unset URI

STAMP=$(date +%Y%m%d-%H%M)
OUT="$DIR/daily/dumuwaks-$STAMP.archive.gz.age"
PART="$OUT.part"

# pipefail: a failed dump fails the whole line even though age succeeded.
if ! mongodump --quiet --config "$CONF" --archive --gzip 2>"$DIR/.dump-errors" | age -R "$RECIPIENT" -o "$PART"; then
  fail "mongodump or age failed ($(tail -c 300 "$DIR/.dump-errors" | tr -d '\n"' | sed -E 's#mongodb(\+srv)?://[^ ]*#<uri>#g'))"
fi
rm -f "$DIR/.dump-errors"

SIZE=$(stat -c %s "$PART")
# An empty database still makes a few hundred bytes; a real one is far bigger.
[ "$SIZE" -gt 4096 ] || fail "backup is only $SIZE bytes"
head -c 21 "$PART" | grep -q '^age-encryption.org/v1' || fail "output is not an age file"
mv "$PART" "$OUT"

# Sunday, or no weekly copy in 6 days (a missed Sunday): keep this one as weekly.
if [ "$(date +%u)" = 7 ] || [ -z "$(find "$DIR/weekly" -name '*.age' -mtime -6 -print -quit)" ]; then
  ln "$OUT" "$DIR/weekly/" 2>/dev/null || cp "$OUT" "$DIR/weekly/"
fi

find "$DIR/daily" -name 'dumuwaks-*.age' -mtime +"$DAILY_DAYS" -delete
find "$DIR/weekly" -name 'dumuwaks-*.age' -mtime +"$WEEKLY_DAYS" -delete
find "$DIR" -name '*.part' -mmin +120 -delete

printf '{"at":"%s","ok":true,"file":"%s","bytes":%s,"daily":%s,"weekly":%s}\n' \
  "$(date -Is)" "$(basename "$OUT")" "$SIZE" \
  "$(find "$DIR/daily" -name '*.age' | wc -l)" "$(find "$DIR/weekly" -name '*.age' | wc -l)" > "$DIR/last.json"
log "ok $(basename "$OUT") $(numfmt --to=iec "$SIZE")"
