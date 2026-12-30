#!/bin/bash
# On a Mac nobody is using: installs the app from its disk image, opens it, has it update itself, closes and
# reopens its window, and checks that it starts and stops what it carries. The feed is not there yet when the app
# first asks for it. Then opens links to a stand-in Azure DevOps while the app is signed out, running, without its
# window and not running, and links the browser has to get. Copies and shares the link of a pull request in between,
# also at the largest and the smallest size.
# Selects lines of a log and copies them with the key, a right click and the menu.
# Goes back and forward with the title bar, the keys, the menu and a mouse.
# Last, drags a ticket on the board and takes it back, and narrows the board to the current sprint.
set -euo pipefail
cd "$(dirname "$0")/.."
seen=$PWD/out/try
app="/Applications/ADO Pocket.app"
mkdir -p "$seen"
key=$(mktemp -d)
feed=0
azure=0
cleanup() {
  [ "$feed" = 0 ] || kill "$feed"
  [ "$azure" = 0 ] || kill "$azure"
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
  screencapture -x "$seen/failed.png" || true
  cp "$HOME/Library/Application Support/ADO Pocket/engine.log" "$seen/" || true
  exit 1
}
# A runner now and then refuses a picture while another app is opening.
picture() { within 20 screencapture -x "$seen/$1.png"; }
runs() { pgrep -f "$1"; }
gone() { ! pgrep -f "$1"; }
is_version() { [ "$(defaults read "$app/Contents/Info" CFBundleShortVersionString)" = "$1" ]; }
is_new() { local pid; pid=$(pgrep -f "MacOS/ADO Pocket") && [ "$pid" != "$first" ]; }
windows() { osascript -e 'tell application "System Events" to count windows of process "ADO Pocket"'; }
has_windows() { [ "$(windows)" = "$1" ]; }
press() {
  case ${4:-} in
    right) mouse "$1" "$2" "$3" MouseMoved RightMouseDown RightMouseUp ;;
    control) mouse "$1" "$2" "$3" Control MouseMoved LeftMouseDown LeftMouseUp ;;
    *) mouse "$1" "$2" "$3" MouseMoved LeftMouseDown LeftMouseUp ;;
  esac
}
mouse() {
  osascript -l JavaScript - "$@" <<'JS'
ObjC.import('CoreGraphics');
function run([side, right, down, ...asked]) {
  const shown = Application('System Events').processes.byName('ADO Pocket').windows[0];
  const [x, y] = shown.position();
  const start = side === 'middle' ? shown.size()[0] / 2 : 0;
  const at = $.CGPointMake(x + start + Number(right), y + Number(down));
  const control = asked.includes('Control');
  const other = asked.includes('Forward') ? 4 : 3;
  for (const kind of asked.filter((k) => k !== 'Control' && k !== 'Forward')) {
    const button = kind.startsWith('Right') ? 1 : kind.startsWith('Other') ? other : 0;
    const event = $.CGEventCreateMouseEvent(null, $[`kCGEvent${kind}`], at, button);
    $.CGEventSetFlags(event, control ? $.kCGEventFlagMaskControl : 0);
    $.CGEventPost($.kCGHIDEventTap, event);
    delay(0.2);
  }
}
JS
}

scripts/package.sh 1.0.0
open out/ADO-Pocket.dmg
within 20 test -d "/Volumes/ADO Pocket/ADO Pocket.app"
sleep 3
picture disk
ditto "/Volumes/ADO Pocket/ADO Pocket.app" "$app"
hdiutil detach -quiet "/Volumes/ADO Pocket"

scripts/package.sh 1.0.1
echo '{"tag_name":"v1.0.1","assets":[{"name":"ADO-Pocket-1.0.1-mac.zip","browser_download_url":"http://127.0.0.1:8123/ADO-Pocket-1.0.1-mac.zip"}]}' > out/feed.json

open --env ADO_POCKET_FEED=http://127.0.0.1:8123/feed.json "$app"
within 20 runs Helpers/ado-pocket-engine
sleep 3
picture start

python3 -m http.server 8123 --bind 127.0.0.1 -d out 2> "$seen/feed.log" &
feed=$!
within 45 grep feed.json "$seen/feed.log"
sleep 2
picture offer
first=$(pgrep -f "MacOS/ADO Pocket")
press middle 67 72
within 60 is_version 1.0.1
within 20 is_new
within 20 runs Helpers/ado-pocket-engine
sleep 3
picture updated
codesign --verify --deep --strict "$app"

press left 26 26
within 5 has_windows 0
runs Helpers/ado-pocket-engine > /dev/null
open "$app"
within 5 has_windows 1

is_size() { grep "\"size\":$1[,}]" "$HOME/Library/Application Support/ADO Pocket/settings.json"; }
keys() { osascript -e "tell application \"System Events\" to keystroke \"$1\" using command down"; }
keys =
within 5 is_size 115
keys +
within 5 is_size 130
sleep 1
picture size-largest
osascript -e 'tell application "System Events" to tell process "ADO Pocket" to click menu bar item "View" of menu bar 1'
sleep 1
picture size-menu
osascript -e 'tell application "System Events" to key code 53'
osascript -e 'quit app "ADO Pocket"'
within 10 gone "MacOS/ADO Pocket"
open --env ADO_POCKET_FEED=http://127.0.0.1:8123/feed.json "$app"
within 20 has_windows 1
sleep 2
picture size-reopened
keys 0
within 5 is_size 100
for size in 85 75; do
  keys -
  within 5 is_size "$size"
done
sleep 1
picture size-smallest
osascript -e 'tell application "System Events" to tell process "ADO Pocket" to click menu item "Actual Size" of menu 1 of menu bar item "View" of menu bar 1'
within 5 is_size 100

osascript -e 'quit app "ADO Pocket"'
within 10 gone "MacOS/ADO Pocket"
within 10 gone Helpers/ado-pocket-engine

rm -rf "out/ADO Pocket.app" out/stand-in.env
bun scripts/stand-in.ts out/stand-in.env > "$seen/asked.log" &
azure=$!
within 20 test -s out/stand-in.env
settings=(--env ADO_POCKET_FEED=http://127.0.0.1:8123/feed.json)
while IFS= read -r line; do settings+=(--env "$line"); done < out/stand-in.env
step=$(sed -n 's/^STEP=//p' out/stand-in.env)
shop=https://dev.azure.com/acme/Web%20Shop
asked() { grep "$1" "$seen/asked.log"; }

open "${settings[@]}" -a "$app" "$shop/_git/acme-shop-app/pullrequest/101?discussionId=5000"
within 20 runs Helpers/ado-pocket-engine
sleep 3
picture link-signed-out
press middle 0 390
sleep 5
picture link-choosing
press middle 0 369
within 20 asked pullRequests/101/commits
sleep 3
picture link-thread

copied() { [[ "$(pbpaste)" == */pullrequest/"$1" ]]; }
copy_link() { osascript -e 'tell application "System Events" to keystroke "c" using {command down, shift down}'; }
copy_link
within 5 copied 101
press left 120 385 right
sleep 1
picture row-menu
dark_mode() { osascript -e "tell application \"System Events\" to tell appearance preferences to set dark mode to $1"; }
dark_mode true
sleep 2
picture row-menu-dark
dark_mode false
sleep 2
press left 150 409
within 5 copied 102
press left 120 330 control
sleep 1
picture row-menu-control
press left 150 354 control
within 5 copied 104
press left 120 385 right
press left 150 437
sleep 3
picture row-share
osascript -e 'tell application "System Events" to key code 53'
sleep 1
picture row-shared

press_at() { press left $(($2 * $1 / 100)) $((52 + ($3 - 52) * $1 / 100)) "${4:-}"; }
keys +
within 5 is_size 115
keys +
within 5 is_size 130
press_at 130 120 385 right
sleep 1
picture row-menu-largest
press_at 130 150 409
within 5 copied 102
press_at 130 120 385 right
press_at 130 150 437
sleep 3
picture row-share-largest
osascript -e 'tell application "System Events" to key code 53'
sleep 1
keys 0
within 5 is_size 100
keys -
within 5 is_size 85
keys -
within 5 is_size 75
press_at 75 120 330 right
sleep 1
picture row-menu-smallest
press_at 75 150 354
within 5 copied 104
keys 0
within 5 is_size 100

open "ado-pocket://dev.azure.com/ACME/web%20shop/_build/results?view=logs&buildId=9002&t=$step"
within 10 asked builds/9002/logs/
sleep 2
picture link-log

copied_log() { [[ "$(pbpaste)" == *PASSED*$'\n'*test_value_* ]]; }
mouse left 640 200 MouseMoved LeftMouseDown
mouse left 700 230 LeftMouseDragged
mouse left 800 260 LeftMouseDragged LeftMouseUp
picture log-selected
keys c
within 5 copied_log
pbcopy < /dev/null
press left 700 225 right
sleep 1
picture log-menu
press left 720 239
within 5 copied_log
pbcopy < /dev/null
osascript -e 'tell application "System Events" to tell process "ADO Pocket" to click menu item "Copy" of menu 1 of menu bar item "Edit" of menu bar 1'
within 5 copied_log

press left 26 26
within 5 has_windows 0
open -a "$app" "https://acme.visualstudio.com/Web%20Shop/_git/acme-shop-app/pullrequest/102?_a=files&path=%2Fsrc%2Fvalues.ts"
within 10 asked pullRequests/102/commits
within 5 has_windows 1
sleep 2
picture link-file

open -a "$app" "$shop/_workitems/edit/4321"
within 10 asked _apis/wit/workitems/4321
sleep 3
picture link-ticket
open -a "$app" https://dev.azure.com/acme/_workitems/edit/4322
within 10 asked _apis/wit/workitems/4322
sleep 3
picture link-ticket-short
copied_ticket() { [[ "$(pbpaste)" == */_workitems/edit/"$1" ]]; }
copy_link
within 5 copied_ticket 4322

shows() {
  sleep 1
  copy_link
  within 5 "$@"
}
press left 133 26
shows copied_ticket 4321
keys '['
shows copied 102
osascript -e 'tell application "System Events" to tell process "ADO Pocket" to click menu bar item "Go" of menu bar 1'
sleep 1
picture go-menu
osascript -e 'tell application "System Events" to key code 53'
osascript -e 'tell application "System Events" to tell process "ADO Pocket" to click menu item "Forward" of menu 1 of menu bar item "Go" of menu bar 1'
shows copied_ticket 4321
mouse left 600 300 MouseMoved OtherMouseDown OtherMouseUp
shows copied 102
mouse left 600 300 MouseMoved OtherMouseDown OtherMouseUp Forward
shows copied_ticket 4321
keys ']'
shows copied_ticket 4322
picture go-forward

for elsewhere in "$shop/_workitems/edit/5" https://dev.azure.com/acme/Archive/_git/app/pullrequest/104; do
  open -a "$app" "$elsewhere"
  within 20 runs Safari.app/Contents/MacOS/Safari
  sleep 3
  picture link-elsewhere
  pkill -x Safari
  within 10 gone Safari.app/Contents/MacOS/Safari
done
if asked pullRequests/104/commits; then exit 1; fi

osascript -e 'quit app "ADO Pocket"'
within 10 gone "MacOS/ADO Pocket"
open "${settings[@]}" -a "$app" "$shop/_git/acme-shop-app/pullrequest/103"
within 20 asked pullRequests/103/commits
sleep 3
picture link-cold

count_changes() { grep -c "^PATCH .*workitems/" "$seen/asked.log" || true; }
earlier=$(count_changes)
changes() { [ "$(count_changes)" -ge "$((earlier + $1))" ]; }
keys() { osascript -e "tell application \"System Events\" to keystroke \"$1\" using command down"; }
keys 3
within 10 asked teamsettings/iterations
within 10 asked _apis/wit/workitemsbatch
within 10 changes 1
sleep 2
picture board
mouse left 100 150 MouseMoved LeftMouseDown
mouse left 130 160 LeftMouseDragged
mouse left 360 230 LeftMouseDragged LeftMouseDragged
picture board-carrying
mouse left 360 230 LeftMouseUp
within 10 changes 2
sleep 1
picture board-moved
keys z
within 10 changes 3
sleep 1
picture board-back
open_edit() {
  osascript -e 'tell application "System Events" to tell process "ADO Pocket" to click menu bar item "Edit" of menu bar 1'
  sleep 1
}
choose_edit() { osascript -e "tell application \"System Events\" to tell process \"ADO Pocket\" to click menu item \"$1\" of menu 1 of menu bar item \"Edit\" of menu bar 1"; }
open_edit
picture edit-menu
choose_edit Redo
within 10 changes 4
sleep 1
picture board-again
open_edit
choose_edit Undo
within 10 changes 5
sleep 1
picture board-back-again
press left 340 69
sleep 1
picture board-sprints
read_board() { [ "$(asked wit/wiql | wc -l)" -gt "$1" ]; }
before=$(asked wit/wiql | wc -l)
press left 340 135
within 10 read_board "$before"
sleep 2
picture board-sprint
osascript -e 'quit app "ADO Pocket"'
within 10 gone Helpers/ado-pocket-engine
