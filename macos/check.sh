#!/bin/bash
# Offline contract test. No WKWebView window and no requests to model providers.
set -euo pipefail
cd "$(dirname "$0")/.."
cache="${TMPDIR:-/tmp}/BlindTapeSwift"
mkdir -p "$cache"
xcrun swiftc -swift-version 6 -module-cache-path "$cache" \
  macos/Review.swift macos/check.swift -o "$cache/check"

./node_modules/.bin/esbuild --bundle --platform=node --format=cjs --loader=ts <<'JS' | node | "$cache/check"
import {makePrompt, makePredictionPrompt, instructions, predictionInstructions, growthInstructions} from './src/ai.ts'
import {analyze} from './src/review.ts'
import {contextMetrics} from './src/market.ts'
import {horizons, tags, score} from './src/engine.ts'
import {walkRows} from './src/walk.ts'
import {growthSample} from './src/growthData.ts'
import cases from './src/data/cases.json'
const skill = {id:'fixture', name:'测试方法', content:'# 测试方法\n核对量价、均线和“支撑位”。'}
console.log(JSON.stringify({review:instructions, predict:predictionInstructions, growth:growthInstructions}))
const day = '2026-12-19'
const bank = new Map(cases.map(t => [t.id, t]))
const entries = cases.map((t, i) => ({
  id: String(i), caseId: t.id, day, created: Date.parse(day) + cases.length - i,
  direction: i % 2 ? 'up' : 'down', horizon: horizons[i % horizons.length],
  confidence: 50 + i%11*5, tags: [tags[i % tags.length]], note: 'private',
}))
const predictions = score(entries, bank)
const walks = walkRows(entries.slice(0, 2).map(({id, caseId, day, created}) => ({
  id, caseId, day, created, total: 5,
  decisions: Array.from({length: 5}, (_, i) => ({action: i === 4 ? 'buy' : 'watch', note: 'private'})),
})), bank)
const reports = [{mode: 'predict', rows: predictions}, {mode: 'walk', rows: walks}].flatMap(input => [
  growthSample(input, true, {kind: 'week'}, day),
  growthSample(input, false, {kind: 'last', count: 1}, day),
])
console.log(JSON.stringify(reports.map(report => JSON.stringify(report.summary))))
for (const [i, item] of cases.entries()) {
  for (const horizon of horizons) {
    const provider = ['deepseek', 'glm', 'local'][(i+horizon) % 3]
    const direction = i % 2 ? 'up' : 'down'
    const selected = [tags[i % tags.length]]
    const {metrics} = analyze(item.bars, horizon, direction, selected, item.warmup)
    const prompt = makePrompt({horizon, direction, confidence:50 + i%11*5, tags:selected},
                               {...metrics, ...contextMetrics(item).metrics})
    const selectedSkill = i%2 ? skill : undefined
    const prediction = makePredictionPrompt(item, horizon, selectedSkill)
    console.log(JSON.stringify([provider, prompt, prediction, selectedSkill?.content ?? '']))
  }
}
JS
