#!/bin/bash
# Dated copies of the journal, made on the server or pulled from it to another machine.
#
#   backup.sh make <data-folder> <backups-folder>             on the server (needs Docker)
#   backup.sh pull <user@server:backups-folder> <folder>      on another machine (needs SSH)
#
# Keeps the 14 newest copies and the last one of each of the 12 newest months. Copies are
# counted, not aged, so if backups stop nothing more is deleted. Unchanged images are hard
# links to the previous copy and take no extra space. Everything in them is encrypted.
# Both leave a note of when they last worked, and the app warns when that is too long ago.
set -Eeuo pipefail
umask 077
export LC_ALL=C
CONTAINER=${CONTAINER:-journaler-journaler-1}

log() { echo "$(date '+%F %T') $*"; }
trap 'log "FAILED (line $LINENO)" >&2' ERR

copies() { find "$1" -mindepth 1 -maxdepth 1 -type d -regextype posix-extended -regex '.*/[0-9]{4}-[0-9]{2}-[0-9]{2}' -printf '%f\n' | sort -r; }

prune() {
  local all keep
  all=$(copies "$1")
  keep=$( { head -n 14 <<<"$all"; awk '!seen[substr($0, 1, 7)]++' <<<"$all" | head -n 12; } | sort -u)
  comm -23 <(sort <<<"$all") <(echo "$keep") | while read -r old; do
    [ -n "$old" ] && rm -rf -- "${1:?}/$old" && log "removed $old"
  done
}

make() {
  local data=$1 dest=$2 today previous staging
  today=$(date +%F)
  mkdir -p "$dest"
  exec 9>"$dest/.lock"
  flock -n 9 || { log "another backup is running"; exit 1; }
  # Tell the app when another machine last fetched the copies (see pull).
  if [ -f "$dest/.pulled" ]; then cp "$dest/.pulled" "$data/.backup-pulled"; fi
  # The app's own tool gives a consistent copy while it's running.
  staging=.backup-staging
  rm -rf "${data:?}/$staging" "$dest/.partial"
  docker exec "$CONTAINER" node --no-warnings src/backup.ts "/data/$staging" >/dev/null
  # Only a copy whose database is intact counts.
  docker exec "$CONTAINER" node --no-warnings -e '
    const { DatabaseSync } = require("node:sqlite");
    const db = new DatabaseSync(process.argv[1], { readOnly: true });
    if (db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok") throw new Error("damaged copy");
  ' "/data/$staging/journal.db"
  previous=$(copies "$dest" | grep -vx "$today" | head -n 1 || true)
  mkdir "$dest/.partial"
  rsync -r --checksum ${previous:+--link-dest="$(realpath "$dest/$previous")"} "$data/$staging/" "$dest/.partial/"
  rm -rf "${data:?}/$staging" "${dest:?}/$today"
  mv "$dest/.partial" "$dest/$today"
  # The app warns when this gets old.
  date +%s >"$data/.backup-made"
  log "made $today ($(du -sh "$dest/$today" | cut -f1), $(copies "$dest" | wc -l) copies)"
  prune "$dest"
}

pull() {
  local from=$1 dest=$2
  mkdir -p "$dest"
  # Never deletes here because of something missing there.
  rsync -aH --exclude '/.*' -e 'ssh -o BatchMode=yes -o ConnectTimeout=10' "$from/" "$dest/"
  if [[ $from == *:* ]]; then
    ssh -o BatchMode=yes -o ConnectTimeout=10 "${from%%:*}" "date +%s >$(printf %q "${from#*:}")/.pulled" || log "couldn't note this on the server"
  fi
  log "pulled; newest is $(copies "$dest" | head -n 1), $(copies "$dest" | wc -l) copies"
  prune "$dest"
}

case ${1:-} in
  make | pull) [ $# -eq 3 ] || { echo "Usage: backup.sh $1 <from> <to>" >&2; exit 2; }; "$@" ;;
  *) sed -n '2,11p' "$0"; exit 2 ;;
esac
