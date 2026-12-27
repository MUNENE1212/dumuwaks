#!/bin/bash
# On the director's PC: bring the newest weekly DumuWaks backup home, keep 8.
# Safe to run every day (cron, at login): it pulls only when the newest copy
# here is older than 6 days, so a PC that was off on Sunday catches up.
# The files stay encrypted; the key to open them is on this PC only
# (~/.config/dumuwaks-backup/age.key). See docs/BACKUPS.md.
set -euo pipefail
HOST=${DW_BACKUP_HOST:-baitech-vps}
HERE=${DW_BACKUP_HOME:-$HOME/Backups/dumuwaks-db}
KEEP=${DW_BACKUP_KEEP:-8}
mkdir -p "$HERE"; chmod 700 "$HERE"

if [ "${1:-}" != "--now" ] && [ -n "$(find "$HERE" -name 'dumuwaks-*.age' -mtime -6 -print -quit)" ]; then
  exit 0
fi

NEWEST=$(ssh -o BatchMode=yes -o ConnectTimeout=20 "$HOST" 'ls -1t /var/backups/dumuwaks-db/weekly/dumuwaks-*.age 2>/dev/null | head -1')
[ -n "$NEWEST" ] || { echo "$(date -Is) no weekly backup on $HOST yet"; exit 1; }
rsync -t --partial "$HOST:$NEWEST" "$HERE/"
F="$HERE/$(basename "$NEWEST")"
head -c 21 "$F" | grep -q '^age-encryption.org/v1' || { echo "$(date -Is) $F is not an age file"; exit 1; }
ls -1t "$HERE"/dumuwaks-*.age | tail -n +"$((KEEP + 1))" | xargs -r rm -f
echo "$(date -Is) have $(basename "$F") ($(du -h "$F" | cut -f1)), $(ls "$HERE"/dumuwaks-*.age | wc -l) kept"
