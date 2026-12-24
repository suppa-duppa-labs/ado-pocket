#!/bin/bash
# On a Mac nobody is using: installs the app from its disk image, opens it, has it update itself, closes and
# reopens its window, and checks that it starts and stops what it carries. The feed is not there yet when the app
# first asks for it.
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
windows() { osascript -e 'tell application "System Events" to count windows of process "ADO Pocket"'; }
has_windows() { [ "$(windows)" = "$1" ]; }
press() {
  osascript -l JavaScript - "$@" <<'JS'
ObjC.import('CoreGraphics');
function run([side, right, down]) {
  const shown = Application('System Events').processes.byName('ADO Pocket').windows[0];
  const [x, y] = shown.position();
  const start = side === 'middle' ? shown.size()[0] / 2 : 0;
  const at = $.CGPointMake(x + start + Number(right), y + Number(down));
  for (const kind of [$.kCGEventMouseMoved, $.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp]) {
    $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent(null, kind, at, 0));
    delay(0.2);
  }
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

open --env ADO_POCKET_FEED=http://127.0.0.1:8123/feed.json "$app"
within 20 runs Helpers/ado-pocket-engine
sleep 3
screencapture -x "$seen/start.png"

python3 -m http.server 8123 --bind 127.0.0.1 -d out 2> "$seen/feed.log" &
feed=$!
within 45 grep feed.json "$seen/feed.log"
sleep 2
screencapture -x "$seen/offer.png"
first=$(pgrep -f "MacOS/ADO Pocket")
press middle 67 72
within 60 is_version 1.0.1
within 20 is_new
within 20 runs Helpers/ado-pocket-engine
sleep 3
screencapture -x "$seen/updated.png"
codesign --verify --deep --strict "$app"

press left 26 26
within 5 has_windows 0
runs Helpers/ado-pocket-engine > /dev/null
open "$app"
within 5 has_windows 1

osascript -e 'quit app "ADO Pocket"'
within 10 gone "MacOS/ADO Pocket"
within 10 gone Helpers/ado-pocket-engine
