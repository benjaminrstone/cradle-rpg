#!/usr/bin/env bash
# Runs on the server: put one version in place, or take it away. It touches only that version's
# own folder, never the main game's release, and never restarts anything (serve.py reads the
# versions folder as it goes).
#   publish_version.sh publish NAME TARBALL
#   publish_version.sh retire NAME
set -euo pipefail
action=$1
name=$2
VERSIONS="${CRADLE_ROOT:-/srv/cradle}/versions"
SITE="http://127.0.0.1:${CRADLE_PORT:-3010}"

[[ "$name" =~ ^[a-z0-9]([a-z0-9-]{0,28}[a-z0-9])?$ ]] || { echo "Not a version name: $name"; exit 1; }
live="$VERSIONS/$name"
next="$VERSIONS/.next-$name"
old="$VERSIONS/.old-$name"

if [ "$action" = retire ]; then
  rm -rf "$live" "$next" "$old"
  echo "Retired $name. Its saved fights stay in the data folder."
  exit 0
fi
[ "$action" = publish ] || { echo "Unknown action: $action"; exit 1; }

mkdir -p "$VERSIONS"
# An earlier run that was cut off between the two moves left only the old copy: put it back.
if [ ! -d "$live" ] && [ -d "$old" ]; then mv "$old" "$live"; fi
rm -rf "$next" "$old"
if tar tvzf "$3" | grep -qv '^[-d]'; then
  echo "The version holds something that isn't a plain file; not publishing it."
  exit 1
fi
mkdir "$next"
tar xzf "$3" -C "$next" --no-same-owner
if [ -d "$live" ]; then mv "$live" "$old"; fi
mv "$next" "$live"

answers() {
  local f
  curl -fsS -o /dev/null "$SITE/v/$name/" && curl -fsS -o /dev/null "$SITE/v/$name/styles.css" || return 1
  for f in "$live"/src/*.js; do
    curl -fsS -o /dev/null "$SITE/v/$name/src/${f##*/}" || return 1
  done
}
for _ in $(seq 1 "${CRADLE_TRIES:-15}"); do
  if answers; then
    rm -rf "$old"
    echo "Published $name."
    exit 0
  fi
  sleep 1
done
echo "The version doesn't answer. Putting back what was there before."
rm -rf "$live"
if [ -d "$old" ]; then mv "$old" "$live"; fi
exit 1
