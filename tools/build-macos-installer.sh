#!/bin/bash
# Build a native, architecture-specific drag-to-Applications disk image.
set -euo pipefail
[[ "$(uname -s)" == Darwin ]] || { echo "Build on macOS." >&2; exit 1; }
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NODE_VERSION="v24.13.0"
MACHINE="$(uname -m)"
ARCH="$MACHINE"
MIN_OS=13.5
TARGET="$MACHINE-apple-macosx$MIN_OS"
case "$ARCH" in
  arm64) SHA="d595961e563fcae057d4a0fb992f175a54d97fcc4a14dc2d474d92ddeea3b9f8" ;;
  x86_64) ARCH=x64; SHA="6f03c1b48ddbe1b129a6f8038be08e0899f05f17185b4d3e4350180ab669a7f3" ;;
  *) echo "Unsupported architecture: $ARCH" >&2; exit 1 ;;
esac
OUT="${1:-$ROOT/dist}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
VERSION="$(awk -F '"' '/"version":/ {print $4; exit}' "$ROOT/package.json")"
DMG="$OUT/ZIDEKICK-$VERSION-macos-$ARCH.dmg"
[[ ! -e "$DMG" ]] || { echo "Output already exists: $DMG" >&2; exit 1; }
TMP="$(mktemp -d "${TMPDIR:-/tmp}/zidekick-build.XXXXXXXX")"
trap 'rm -rf "$TMP"' EXIT
ARCHIVE="node-$NODE_VERSION-darwin-$ARCH.tar.gz"
if [[ -n "${ZIDEKICK_NODE_ARCHIVE:-}" ]]; then
  cp "$ZIDEKICK_NODE_ARCHIVE" "$TMP/$ARCHIVE"
else
  curl --fail --location --proto '=https' --tlsv1.2 "https://nodejs.org/dist/$NODE_VERSION/$ARCHIVE" -o "$TMP/$ARCHIVE"
fi
echo "$SHA  $TMP/$ARCHIVE" | shasum -a 256 -c -
tar -xzf "$TMP/$ARCHIVE" -C "$TMP"
NODE="$TMP/node-$NODE_VERSION-darwin-$ARCH"
STAGE="$TMP/image"
APP="$STAGE/ZIDEKICK.app"
CONTENTS="$APP/Contents"
RES="$CONTENTS/Resources"
HELPERS="$CONTENTS/Helpers"
mkdir -p "$CONTENTS/MacOS" "$HELPERS" "$RES/app" "$TMP/swift-cache"
bash "$ROOT/packaging/macos/stage-runtime.sh" "$RES/app"
xcrun swiftc -O -target "$TARGET" -module-cache-path "$TMP/swift-cache" "$ROOT/packaging/macos/make-icons.swift" -o "$TMP/make-icons"
"$TMP/make-icons" "$ROOT/public/icon-512.png" "$TMP/icon.png"
mkdir "$TMP/ZIDEKICK.iconset"
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$TMP/icon.png" --out "$TMP/ZIDEKICK.iconset/icon_${size}x${size}.png" >/dev/null
  double=$((size * 2))
  sips -z "$double" "$double" "$TMP/icon.png" --out "$TMP/ZIDEKICK.iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$TMP/ZIDEKICK.iconset" -o "$RES/ZIDEKICK.icns"
cp -X "$NODE/bin/node" "$HELPERS/node"
cp -X "$NODE/LICENSE" "$RES/Node-LICENSE"
for lang in de en es fr it; do
  dir="$ROOT/packaging/macos/$lang.lproj"
  [[ ! -L "$dir" && ! -L "$dir/Localizable.strings" ]]
  plutil -lint "$dir/Localizable.strings"
  mkdir "$RES/$lang.lproj"
  cp -X "$dir/Localizable.strings" "$RES/$lang.lproj/"
done
xcrun swiftc -O -target "$TARGET" -module-cache-path "$TMP/swift-cache" "$ROOT/packaging/macos/launcher.swift" "$ROOT/packaging/macos/main.swift" -o "$CONTENTS/MacOS/ZIDEKICK"
xcrun swiftc -O -target "$TARGET" -module-cache-path "$TMP/swift-cache" "$ROOT/src/steer-macos.swift" -o "$HELPERS/steer-macos"
cat > "$CONTENTS/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>ZIDEKICK</string>
<key>CFBundleIdentifier</key><string>app.zidekick.desktop</string>
<key>CFBundleDevelopmentRegion</key><string>en</string>
<key>CFBundleName</key><string>ZIDEKICK</string>
<key>CFBundleIconFile</key><string>ZIDEKICK</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>$VERSION</string>
<key>CFBundleVersion</key><string>$VERSION</string>
<key>LSUIElement</key><true/>
<key>LSMinimumSystemVersion</key><string>$MIN_OS</string>
</dict></plist>
PLIST
plutil -lint "$CONTENTS/Info.plist"
[[ "$(plutil -extract LSMinimumSystemVersion raw "$CONTENTS/Info.plist")" == "$MIN_OS" ]]
for binary in "$CONTENTS/MacOS/ZIDEKICK" "$HELPERS/node" "$HELPERS/steer-macos"; do
  lipo -verify_arch "$MACHINE" "$binary"
  min="$(xcrun vtool -show-build "$binary" | awk '/minos/ {print $2}')"
  echo "$(basename "$binary") targets macOS $min ($MACHINE)"
  [[ -n "$min" && "$(printf '%s\n' "$MIN_OS" "$min" | sort -V | tail -1)" == "$MIN_OS" ]] ||
    { echo "Incompatible deployment target: $binary" >&2; exit 1; }
done
codesign --force --sign - --timestamp=none "$HELPERS/node"
codesign --force --sign - --timestamp=none "$HELPERS/steer-macos"
codesign --force --sign - --timestamp=none "$APP"
codesign --verify --deep --strict "$APP"
[[ ! -L "$ROOT/packaging/macos/live-ride-checklist.md" ]]
cp -X "$ROOT/packaging/macos/live-ride-checklist.md" "$STAGE/Live-ride checklist.md"
ln -s /Applications "$STAGE/Applications"
# On Codemagic, hdiutil can underestimate the space needed for the app bundle.
hdiutil create -size 400m -volname ZIDEKICK -srcfolder "$STAGE" -format UDZO "$TMP/installer.dmg"
mv "$TMP/installer.dmg" "$DMG"
echo "Built $DMG"
