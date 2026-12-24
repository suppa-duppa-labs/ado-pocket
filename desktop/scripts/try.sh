#!/bin/bash
# Installs the packaged app on a Mac nobody is using, opens it, and checks that it starts and stops what it carries.
set -euo pipefail
cd "$(dirname "$0")/.."
seen=$PWD/out/try
mkdir -p "$seen"
key=$(mktemp -d)
trap 'rm -rf "$key"' EXIT
scripts/signing-key.sh "$key/key.p12" "$key/password"
SIGNING_KEY=$key/key.p12 SIGNING_PASSWORD_FILE=$key/password scripts/package.sh 1.0.1

within() {
  local seconds=$1
  shift
  for _ in $(seq "$((seconds * 5))"); do
    if "$@" > /dev/null; then return; fi
    sleep 0.2
  done
  echo "Not within $seconds seconds: $*" >&2
  screencapture -x "$seen/failed.png"
  cp "$HOME/Library/Application Support/ADO Pocket/engine.log" "$seen/" || true
  exit 1
}
gone() { ! pgrep -f "$1"; }

open out/ADO-Pocket.dmg
within 20 test -d "/Volumes/ADO Pocket/ADO Pocket.app"
sleep 3
screencapture -x "$seen/disk.png"
ditto "/Volumes/ADO Pocket/ADO Pocket.app" "/Applications/ADO Pocket.app"
hdiutil detach -quiet "/Volumes/ADO Pocket"

open "/Applications/ADO Pocket.app"
within 20 pgrep -f Helpers/ado-pocket-engine
sleep 3
screencapture -x "$seen/start.png"
osascript -e 'quit app "ADO Pocket"'
within 10 gone "MacOS/ADO Pocket"
within 10 gone Helpers/ado-pocket-engine
