#!/bin/bash
# Prove a backup opens and restores, without touching production.
#
#   restore-drill.sh <backup.age> <mongodb-uri-of-a-THROWAWAY-server>
#
# Decrypts with ~/.config/dumuwaks-backup/age.key, restores every collection
# into a database named dw_drill_<date> on the given server, prints the
# collection count and the users count, then drops that database. Refuses any
# server that is not on this machine (127.0.0.1 / localhost).
#
# A REAL restore (after data loss) is the same mongorestore with
# --nsFrom '<live db>.*' --nsTo '<target db>.*' against the real cluster:
# follow docs/BACKUPS.md, "Restoring for real", and do it with the director.
set -euo pipefail
F=${1:?backup file}; TARGET=${2:?throwaway mongodb uri}
KEY=${DW_BACKUP_KEY:-$HOME/.config/dumuwaks-backup/age.key}
case "$TARGET" in
  mongodb://127.0.0.1*|mongodb://localhost*) ;;
  *) echo "refusing: the drill only restores into a local throwaway server"; exit 2 ;;
esac
DRILL="dw_drill_$(date +%Y%m%d%H%M%S)"
# The live database's name is inside the archive; map whatever it is to DRILL.
age -d -i "$KEY" "$F" | mongorestore --quiet --uri "$TARGET" --archive --gzip \
  --nsFrom '$db$.$coll$' --nsTo "$DRILL"'.$coll$'
COUNTS=$(mongosh --quiet "${TARGET%/}/$DRILL" --eval 'print(db.getCollectionNames().length + " collections, " + db.users.countDocuments() + " users")')
echo "restored $(basename "$F"): $COUNTS"
mongosh --quiet "${TARGET%/}/$DRILL" --eval 'db.dropDatabase()' >/dev/null
echo "dropped $DRILL"
