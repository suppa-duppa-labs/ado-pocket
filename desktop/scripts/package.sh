#!/bin/bash
# Builds "ADO Pocket.app" and the archive a release carries, on a Mac: scripts/package.sh VERSION
# SIGNING_KEY and SIGNING_PASSWORD_FILE name what scripts/signing-key.sh made. Without them the app works, but can't update itself.
set -euo pipefail
version=${1:?"Usage: $0 VERSION"}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "A version looks like 1.2.3" >&2; exit 2; }
cd "$(dirname "$0")/.."
work=$(mktemp -d)
keychain="$work/signing.keychain-db"
cleanup() {
  security delete-keychain "$keychain" 2> /dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

app="$work/ADO Pocket.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$work/icon.iconset" out
blood pkg fetch
blood build "${ENTRY:-pocket.main}" --release -o "$app/Contents/MacOS/ADO Pocket"
strip -x "$app/Contents/MacOS/ADO Pocket"

sips -s format png assets/icon.svg --out "$work/icon.png" > /dev/null
for size in 16 32 128 256 512; do
  sips -z $size $size "$work/icon.png" --out "$work/icon.iconset/icon_${size}x$size.png" > /dev/null
  sips -z $((size * 2)) $((size * 2)) "$work/icon.png" --out "$work/icon.iconset/icon_${size}x$size@2x.png" > /dev/null
done
iconutil -c icns "$work/icon.iconset" -o "$app/Contents/Resources/icon.icns"
cp assets/icons.ttf NOTICE "$app/Contents/Resources/"

cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>io.github.suppa-duppa-labs.ado-pocket</string>
  <key>CFBundleName</key><string>ADO Pocket</string>
  <key>CFBundleDisplayName</key><string>ADO Pocket</string>
  <key>CFBundleExecutable</key><string>ADO Pocket</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>LSMinimumSystemVersion</key><string>15.0</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.developer-tools</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>${EXTRA_INFO:-}
</dict>
</plist>
PLIST
plutil -lint "$app/Contents/Info.plist" > /dev/null

if [ -n "${SIGNING_KEY:-}" ]; then
  password=$(cat "$SIGNING_PASSWORD_FILE")
  security create-keychain -p "$password" "$keychain"
  security unlock-keychain -p "$password" "$keychain"
  security import "$SIGNING_KEY" -k "$keychain" -P "$password" -T /usr/bin/codesign > /dev/null
  security set-key-partition-list -S apple-tool:,apple: -s -k "$password" "$keychain" > /dev/null
  identity=$(security find-identity -p codesigning "$keychain" | awk '/ADO Pocket/ { print $2; exit }')
  codesign --force --options runtime --timestamp=none --sign "$identity" --keychain "$keychain" "$app"
else
  codesign --force --sign - "$app"
fi
codesign --verify --strict "$app"

rm -rf "out/ADO Pocket.app" "out/ADO-Pocket-$version-mac.zip"
ditto -c -k --keepParent "$app" "out/ADO-Pocket-$version-mac.zip"
ditto "$app" "out/ADO Pocket.app"
echo "out/ADO-Pocket-$version-mac.zip"
