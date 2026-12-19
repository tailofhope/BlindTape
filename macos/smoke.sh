#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
page="$PWD/dist/BlindTape.app/Contents/Resources/index.html"
if [[ ! -s "$page" ]] || ! grep -q "connect-src 'none'" "$page"; then
  echo '请先运行 macos/build.sh，生成禁止网页直连网络的 macOS 资源。' >&2
  exit 1
fi
cache="${TMPDIR:-/tmp}/BlindTapeSwift"
mkdir -p "$cache"
xcrun swiftc -parse-as-library -swift-version 6 -module-cache-path "$cache" \
  macos/smoke.swift -o "$cache/smoke"
"$cache/smoke" "$page"
