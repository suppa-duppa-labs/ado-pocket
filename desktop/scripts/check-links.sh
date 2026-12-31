#!/bin/bash
# Presses the switch for Azure DevOps links on a Mac, with native/mac.m and native/link.m as they are and without a
# window: scripts/check-links.sh [PICTURES]. native/links_check.m puts made-up apps in place of those of the Mac.
set -euo pipefail
cd "$(dirname "$0")/.."
pictures=${1:-out/links}
rm -rf "$pictures"
mkdir -p "$pictures"
pictures=$(cd "$pictures" && pwd)
work=$(mktemp -d)
playing=
close_browsers() { pkill -f "^$work/apps/" || true; }
trap 'close_browsers; [ -z "$playing" ] || kill "$playing" 2> /dev/null || true; rm -rf "$work"' EXIT
export APPS=$work/apps
FINICKY=se.johnste.finicky CREST=com.pauldavis.crest CHROME=com.google.Chrome SAFARI=com.apple.Safari
page=chrome://extensions/ ready=https://ado-pocket.invalid/ready
turn='click 853 264' more='click 814 264'

blood build pocket.stage.main -o out/stage
clang -std=gnu23 -fobjc-arc -Wall -Wextra -Wno-unused-parameter -arch arm64 -mmacosx-version-min=15.0 -dynamiclib -undefined dynamic_lookup \
  -framework AppKit native/links_check.m -o "$work/links-check.dylib"

helper="$work/ADO Pocket.app/Contents/Helpers/ado-pocket-link"
mkdir -p "$(dirname "$helper")"
scripts/helper.sh "$helper"
# Starts the helper as a browser does, and ends it once it hears that the extension is to go.
cat > "$work/browser.c" <<'C'
#include <stdio.h>
#include <string.h>
#include <unistd.h>
int main(int count, char **args) {
    int in[2], out[2];
    unsigned length;
    char said[1 << 16];
    pipe(in), pipe(out);
    if (!fork()) {
        dup2(in[0], 0), dup2(out[1], 1), close(in[1]);
        execv(args[1], (char *[]){args[1], "chrome-extension://it/", 0});
    }
    close(out[1]);
    FILE *from = fdopen(out[0], "r"), *heard = fopen(args[2], "a");
    while (fread(&length, sizeof length, 1, from) == 1 && fread(said, length, 1, from) == 1) {
        fprintf(heard, "%.*s\n", (int)length, said), fflush(heard);
        if (memmem(said, length, "removed", 7)) return 0;
    }
}
C
clang "$work/browser.c" -o "$work/browser"

app() {
  mkdir -p "$APPS/$1.app/Contents/MacOS"
  cp "$work/browser" "$APPS/$1.app/Contents/MacOS/$1"
  /usr/libexec/PlistBuddy -c "Add CFBundleIdentifier string $2" -c "Add CFBundleName string $1" -c "Add CFBundleExecutable string $1" -c 'Add CFBundleShortVersionString string 4.2.2' "$APPS/$1.app/Contents/Info.plist" > /dev/null
}
fail() {
  echo "$case: $1" >&2
  cat "$APPS/asked" "$work/me/.finicky.js" "$kept/browsers.json" "$work"/heard-* >&2 || true
  exit 1
}
within() {
  for _ in $(seq 100); do
    if "$@" > /dev/null 2>&1; then return; fi
    sleep 0.1
  done
  fail "not within 10 seconds: $*"
}
# A Mac with Finicky, Crest, Chrome and Safari whose default browser is this one, and with this configuration of Finicky.
begins() {
  case=$1
  close_browsers
  rm -rf "$work/me" "$APPS" "$work"/heard-* "$work"/{guided,guided-again,connected,lost,finicky}
  kept="$work/me/Library/Application Support/ADO Pocket"
  mkdir -p "$kept" "$APPS"
  app Finicky $FINICKY
  app Crest $CREST
  app Chrome $CHROME
  app Safari $SAFARI
  printf '#!/bin/sh\n' > "$APPS/Finicky.app/Contents/MacOS/Finicky"
  printf %s "$2" > "$APPS/default"
  if [ -n "${3:-}" ]; then printf '%s\n' "$3" > "$work/me/.finicky.js"; fi
  cp "$work/me/.finicky.js" "$work/me/was" 2> /dev/null || true
  touch "$APPS/asked"
}
# Runs a script of the stage beside this one, after opening the settings.
plays() {
  { printf 'entrance {"signedIn":true,"signIn":null,"needsSetup":false,"pushKey":"","manages":true,"spaces":[{"id":"a","name":"Web Shop","label":"Web Shop","account":"sam","organization":"acme","project":"Web Shop","projectId":null,"home":true,"fixed":false,"hue":1,"azure":"ok","waiting":0}],"accounts":[]}\nsettings\n'; cat; } > "$work/script"
  CFFIXED_USER_HOME=$work/me HOME=$work/me ADO_POCKET_LINKED=1 ADO_POCKET_PERSON=$work/me ADO_POCKET_HOME=$kept ADO_POCKET_HELPER=$helper ADO_POCKET_WEB=$work/web \
    DYLD_INSERT_LIBRARIES=$work/links-check.dylib out/stage http://127.0.0.1:9 token "$work/script" &
  playing=$!
}
ends() { wait "$playing" || fail "the stage stopped"; }
connects() {
  HOME=$work/me "$APPS/$1.app/Contents/MacOS/$1" "$helper" "$work/heard-$1" &
  disown
}
asked() { [ "$(cat "$APPS/asked")" = "$(printf '%s\n' "$@")" ]; }
says() { grep -qF "$2" "$1"; }
theirs="const pocket = 'io.github.suppa-duppa-labs.ado-pocket';
export default {
  defaultBrowser: 'Crest',
  handlers: [{ match: (url, { opener }) => url.host === 'dev.azure.com' && opener?.bundleId !== pocket, browser: pocket }],
};"

begins 'From nothing to both and back' $CREST
plays <<S
shot $pictures/off.png
$turn
until $work/guided
wait 300
shot $pictures/finish.png
until $work/connected
wait 2500
shot $pictures/on.png
$more
until $work/guided-again
$turn
until $work/heard-Crest
wait 1500
shot $pictures/off-again.png
S
within says "$APPS/asked" "$page"
asked "http $FINICKY" "open $FINICKY $ready" guide "open $CREST $page" || fail 'the wrong things were asked'
touch "$work/guided"
within test -f "$pictures/finish.png"
connects Crest
within says "$work/heard-Crest" acme
within says "$kept/browsers.json" "\"worked\":[\"$CREST\"]"
touch "$work/connected"
again() { [ "$(grep -c guide "$APPS/asked")" = 2 ]; }
within again
touch "$work/guided-again"
ends
says "$work/heard-Crest" removed || fail 'the extension stayed'
[ "$(cat "$APPS/default")" = $CREST ] && [ ! -e "$work/me/.finicky.js" ] || fail 'Finicky was not taken back'

begins 'A rule of their own' $FINICKY "$theirs"
plays <<S
shot $pictures/own-rule-finish.png
$more
until $work/connected
wait 2500
shot $pictures/own-rule-on.png
until $work/lost
wait 2500
shot $pictures/repair.png
$turn
wait 1500
shot $pictures/own-rule-off.png
S
within says "$APPS/asked" "$page"
connects Crest
within says "$kept/browsers.json" "\"worked\":[\"$CREST\"]"
touch "$work/connected"
within test -f "$pictures/own-rule-on.png"
close_browsers
touch "$work/lost"
ends
asked guide "open $CREST $page" || fail 'the wrong things were asked'
cmp -s "$work/me/was" "$work/me/.finicky.js" && [ ! -e "$work/me/.finicky.js.before-ado-pocket" ] || fail 'their file changed'
says "$kept/browsers.json" "\"off\":[\"$CREST\"]" || fail 'the extension stayed on'

begins 'A rule of their own, before Finicky is the default browser' $CHROME "$theirs"
plays <<S
$turn
wait 1500
$turn
wait 1500
S
ends
asked "http $FINICKY" guide "open $CREST $page" "http $CHROME" || fail 'the wrong things were asked'
cmp -s "$work/me/was" "$work/me/.finicky.js" || fail 'their file changed'

begins 'A browser without the extension' $SAFARI
plays <<S
$turn
wait 1500
shot $pictures/safari-on.png
S
ends
asked "http $FINICKY" "open $FINICKY $ready" || fail 'the wrong things were asked'
[ ! -e "$kept/browsers.json" ] || fail 'a browser was told of the extension'

begins 'Browsers from 0.27.0, and another default browser' $CREST "$theirs"
printf '{"patterns":["old"],"on":["%s"],"off":[],"worked":["%s"],"version":"0.27.0"}' $CHROME $CHROME > "$kept/browsers.json"
connects Chrome
within says "$work/heard-Chrome" old
plays <<S
wait 500
shot $pictures/kept-off.png
until $work/finicky
settings
wait 1500
shot $pictures/other-browser.png
$turn
wait 1500
S
within says "$work/heard-Chrome" '"patterns":[]'
within test -f "$pictures/kept-off.png"
printf %s $FINICKY > "$APPS/default"
touch "$work/finicky"
within says "$work/heard-Chrome" acme
ends
says "$work/heard-Chrome" removed || fail 'the extension stayed'

begins 'What is new waits for the guide' $CREST
mkdir -p "$work/web/news"
printf '[{"id":"one-switch","version":"0.28.0","apps":["mac"],"title":"Links open here","text":"Turn it on in the settings."}]' > "$work/web/news/news.json"
printf 4 > "$APPS/answers-in"
export ADO_POCKET_TOLD=no
plays <<S
list {"prs":[]}
$turn
key 27
wait 3000
news hidden
until $work/guided
wait 2500
news hidden
shot $pictures/guided.png
until $work/connected
wait 1500
news hidden
wait 4000
news shown
shot $pictures/news.png
S
within says "$APPS/asked" "$page"
touch "$work/guided"
within test -f "$pictures/guided.png"
connects Crest
within says "$kept/browsers.json" "\"worked\":[\"$CREST\"]"
touch "$work/connected"
ends
