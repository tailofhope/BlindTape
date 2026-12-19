#!/bin/bash
# Offline contract test. No WKWebView window and no requests to model providers.
set -euo pipefail
cd "$(dirname "$0")/.."
cache="${TMPDIR:-/tmp}/BlindTapeSwift"
mkdir -p "$cache"
xcrun swiftc -swift-version 6 -module-cache-path "$cache" \
  macos/Review.swift macos/check.swift -o "$cache/check"

./node_modules/.bin/esbuild --bundle --platform=node --format=cjs --loader=ts <<'JS' | node | "$cache/check"
import {makePrompt} from './src/ai.ts'
import {analyze} from './src/review.ts'
import {contextMetrics} from './src/market.ts'
import {horizons, tags} from './src/engine.ts'
import cases from './src/data/cases.json'
for (const [i, item] of cases.entries()) {
  for (const horizon of horizons) {
    const direction = i % 2 ? 'up' : 'down'
    const selected = [tags[i % tags.length]]
    const {metrics} = analyze(item.bars, horizon, direction, selected, item.warmup)
    const prompt = makePrompt({horizon, direction, confidence:50 + i%11*5, tags:selected},
                               {...metrics, ...contextMetrics(item).metrics})
    console.log(prompt)
  }
}
JS
