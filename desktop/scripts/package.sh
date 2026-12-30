#!/bin/bash
# Builds "ADO Pocket.app", the disk image people download and the archive the app updates itself from, on a Mac:
# scripts/package.sh VERSION, after `bun run engine` has made what the app carries.
# SIGNING_KEY and SIGNING_PASSWORD_FILE name what scripts/signing-key.sh made. Without them the app works, but can't update itself.
set -euo pipefail
version=${1:?"Usage: $0 VERSION"}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "A version looks like 1.2.3" >&2; exit 2; }
cd "$(dirname "$0")/.."
[ -x engine/ado-pocket-engine ] || { echo "Run \"bun run engine\" first" >&2; exit 2; }
work=$(mktemp -d)
keychain="$work/signing.keychain-db"
cleanup() {
  security delete-keychain "$keychain" 2> /dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

app="$work/ADO Pocket.app"
mkdir -p out
CARRIES_ENGINE=yes EXTRA_INFO='
  <key>CFBundleURLTypes</key><array><dict>
    <key>CFBundleURLName</key><string>io.github.suppa-duppa-labs.ado-pocket</string>
    <key>CFBundleURLSchemes</key><array><string>ado-pocket</string></array>
  </dict></array>'"${EXTRA_INFO:-}" scripts/bundle.sh "$app" "$version" io.github.suppa-duppa-labs.ado-pocket

if [ -n "${SIGNING_KEY:-}" ]; then
  password=$(cat "$SIGNING_PASSWORD_FILE")
  security create-keychain -p "$password" "$keychain"
  security unlock-keychain -p "$password" "$keychain"
  security import "$SIGNING_KEY" -k "$keychain" -P "$password" -T /usr/bin/codesign > /dev/null
  security set-key-partition-list -S apple-tool:,apple: -s -k "$password" "$keychain" > /dev/null
  # Some versions of macOS only sign with a key that is in the search list. Deleting the keychain takes it off again.
  security list-keychains -d user | tr -d '"' | xargs security list-keychains -d user -s "$keychain"
  identity=$(security find-identity -p codesigning "$keychain" | awk '/ADO Pocket/ { print $2; exit }')
  [ -n "$identity" ] || { echo "$SIGNING_KEY holds no key made by scripts/signing-key.sh" >&2; exit 1; }
  signing=(--options runtime --timestamp=none --sign "$identity" --keychain "$keychain")
else
  signing=(--sign -)
fi
codesign --force "${signing[@]}" --entitlements scripts/engine.entitlements "$app/Contents/Helpers/ado-pocket-engine"
codesign --force "${signing[@]}" "$app/Contents/Helpers/ado-pocket-link"
codesign --force "${signing[@]}" "$app"

rm -rf "out/ADO Pocket.app" "out/ADO-Pocket-$version-mac.zip" out/ADO-Pocket.dmg
ditto -c -k --keepParent "$app" "out/ADO-Pocket-$version-mac.zip"
ditto "$app" "out/ADO Pocket.app"

sips -s format png assets/disk.svg --out "$work/disk@2x.png" > /dev/null
sips -z 400 600 "$work/disk@2x.png" --out "$work/disk.png" > /dev/null
APP="$app" WORK="$work" uvx --from dmgbuild==2.0.0 dmgbuild -s scripts/disk.py "ADO Pocket" out/ADO-Pocket.dmg > /dev/null
[ -z "${SIGNING_KEY:-}" ] || codesign --force "${signing[@]}" out/ADO-Pocket.dmg

mkdir "$work/disk"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$work/disk" out/ADO-Pocket.dmg
codesign --verify --deep --strict "$work/disk/ADO Pocket.app"
hdiutil detach -quiet "$work/disk"
