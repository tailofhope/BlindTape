#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ! -s dist/index.html ]]; then
  echo '请先运行 npm run build 生成 dist/index.html。' >&2
  exit 1
fi

# Never relink or re-sign an executable mapped by a running training session.
stage="$(mktemp -d "${TMPDIR:-/tmp}/BlindTape-build.XXXXXX")"
app="$stage/BlindTape.app"
resources="$app/Contents/Resources"
cache="${TMPDIR:-/tmp}/BlindTapeSwift"
mkdir -p "$app/Contents/MacOS" "$resources" "$cache"
xcrun swiftc -swift-version 6 -target "$(uname -m)-apple-macos13.3" -O -module-cache-path "$cache" \
  macos/main.swift macos/ReviewBridge.swift macos/Review.swift -o "$app/Contents/MacOS/BlindTape"

cp macos/Info.plist "$app/Contents/Info.plist"
plutil -lint "$app/Contents/Info.plist"
# Disallow direct fetch from the bundled page. All AI requests go through ReviewBridge.
LC_ALL=C sed "s|<head>|<head><meta http-equiv=\"Content-Security-Policy\" content=\"connect-src 'none'\">|" \
  dist/index.html > "$resources/index.html"
grep -q "connect-src 'none'" "$resources/index.html"
xcrun swift -module-cache-path "$cache" macos/icon.swift src/icon.svg "$resources/BlindTape.icns"
codesign --force --sign - --timestamp=none "$app"
codesign --verify --deep --strict "$app"
target=dist/BlindTape.app
mkdir -p "$target"
if [[ -d "$target/Contents" ]]; then
  mv "$target/Contents" "$stage/previous-contents"
fi
if ! mv "$app/Contents" "$target/Contents"; then
  if [[ -d "$stage/previous-contents" ]]; then
    mv "$stage/previous-contents" "$target/Contents"
  fi
  exit 1
fi
codesign --verify --deep --strict "$target"
echo "Built $target"
