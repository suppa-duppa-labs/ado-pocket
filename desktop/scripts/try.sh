#!/bin/bash
# On a Mac nobody is using: installs the app from its disk image, opens it, has it update itself, and checks
# that it starts and stops what it carries.
set -euo pipefail
cd "$(dirname "$0")/.."
seen=$PWD/out/try
app="/Applications/ADO Pocket.app"
mkdir -p "$seen"
key=$(mktemp -d)
feed=0
cleanup() {
  [ "$feed" = 0 ] || kill "$feed"
  rm -rf "$key"
}
trap cleanup EXIT
export SIGNING_KEY=$key/key.p12 SIGNING_PASSWORD_FILE=$key/password
scripts/signing-key.sh "$SIGNING_KEY" "$SIGNING_PASSWORD_FILE"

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
runs() { pgrep -f "$1"; }
gone() { ! pgrep -f "$1"; }
is_version() { [ "$(defaults read "$app/Contents/Info" CFBundleShortVersionString)" = "$1" ]; }
is_new() { local pid; pid=$(pgrep -f "MacOS/ADO Pocket") && [ "$pid" != "$first" ]; }
press_update() {
  osascript -l JavaScript <<'JS'
ObjC.import('CoreGraphics');
const shown = Application('System Events').processes.byName('ADO Pocket').windows[0];
const [x, y] = shown.position();
const at = $.CGPointMake(x + shown.size()[0] / 2 + 67, y + 72);
for (const kind of [$.kCGEventMouseMoved, $.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp]) {
  $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, kind, at, 0));
  delay(0.2);
}
JS
}

scripts/package.sh 1.0.0
open out/ADO-Pocket.dmg
within 20 test -d "/Volumes/ADO Pocket/ADO Pocket.app"
sleep 3
screencapture -x "$seen/disk.png"
ditto "/Volumes/ADO Pocket/ADO Pocket.app" "$app"
hdiutil detach -quiet "/Volumes/ADO Pocket"

scripts/package.sh 1.0.1
echo '{"tag_name":"v1.0.1","assets":[{"name":"ADO-Pocket-1.0.1-mac.zip","browser_download_url":"http://127.0.0.1:8123/ADO-Pocket-1.0.1-mac.zip"}]}' > out/feed.json
python3 -m http.server 8123 --bind 127.0.0.1 -d out > /dev/null 2>&1 &
feed=$!

open --env ADO_POCKET_FEED=http://127.0.0.1:8123/feed.json "$app"
within 20 runs Helpers/ado-pocket-engine
sleep 3
screencapture -x "$seen/start.png"
first=$(pgrep -f "MacOS/ADO Pocket")
press_update
within 60 is_version 1.0.1
within 20 is_new
within 20 runs Helpers/ado-pocket-engine
sleep 3
screencapture -x "$seen/updated.png"
codesign --verify --deep --strict "$app"

osascript -e 'quit app "ADO Pocket"'
within 10 gone "MacOS/ADO Pocket"
within 10 gone Helpers/ado-pocket-engine
