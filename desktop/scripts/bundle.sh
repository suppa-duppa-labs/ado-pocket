#!/bin/bash
# Builds an unsigned app on a Mac, named after its folder: scripts/bundle.sh "OUT/NAME.app" VERSION IDENTIFIER.
# ENTRY is where the program starts, EXTRA_INFO goes into Info.plist, TINT is the colour of the icon, and
# CARRIES_ENGINE puts in what `bun run engine` has made, and the extension with the helper that browsers start for it.
set -euo pipefail
app=${1:?} version=${2:?} identifier=${3:?}
name=$(basename "$app" .app)
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$work/icon.iconset"
blood pkg fetch
blood build "${ENTRY:-pocket.main}" --release -o "$app/Contents/MacOS/$name"
strip -x "$app/Contents/MacOS/$name"

sed "s/#0366d6/${TINT:-#0366d6}/" assets/icon.svg > "$work/icon.svg"
sips -s format png "$work/icon.svg" --out "$work/icon.png" > /dev/null
for size in 16 32 128 256 512; do
  sips -z $size $size "$work/icon.png" --out "$work/icon.iconset/icon_${size}x$size.png" > /dev/null
  sips -z $((size * 2)) $((size * 2)) "$work/icon.png" --out "$work/icon.iconset/icon_${size}x$size@2x.png" > /dev/null
done
iconutil -c icns "$work/icon.iconset" -o "$app/Contents/Resources/icon.icns"
cp assets/icons.ttf NOTICE "$app/Contents/Resources/"
if [ -n "${CARRIES_ENGINE:-}" ]; then
  mkdir -p "$app/Contents/Helpers"
  cp engine/ado-pocket-engine "$app/Contents/Helpers/"
  cp -R engine/web "$app/Contents/Resources/web"
  cp -R extension "$app/Contents/Resources/extension"
  scripts/helper.sh "$app/Contents/Helpers/ado-pocket-link"
fi

cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>$identifier</string>
  <key>CFBundleName</key><string>$name</string>
  <key>CFBundleDisplayName</key><string>$name</string>
  <key>CFBundleExecutable</key><string>$name</string>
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
