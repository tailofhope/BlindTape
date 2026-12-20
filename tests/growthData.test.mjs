import assert from 'node:assert/strict'
import test from 'node:test'
import { N } from '../src/engine.ts'
import { requestGrowthReview } from '../src/ai.ts'
import { growthSample, predictGroups, validGrowthMetrics } from '../src/growthData.ts'
import { simulate } from '../src/walk.ts'

const today = '2026-01-03'
const week = { kind: 'week' }
const last = (count) => ({ kind: 'last', count })
const answer = (day, outcome, patch = {}) => ({
  day, created: Date.parse(day), outcome, caseId: 'private-case', note: 'private-note',
  direction: 'up', horizon: 5, confidence: 85, tags: ['量价关系', 'private-tag'],
  tape: { board: 'main', theme: '放量突破', name: 'private-name' },
  prediction: { reason: 'private-answer' }, reflection: 'private-reflection', ...patch,
})
const predict = (rows, scope = week) => growthSample({ mode: 'predict', rows }, false, scope, today)

test('week uses the logged local training day, includes today and six prior days, and compares adjacent weeks', () => {
  const sample = predict([
    answer('2026-01-04', 'win'),
    answer(today, 'flat'),
    answer('2025-12-28', 'loss', { created: Date.parse('2025-12-27T18:00:00Z') }),
    answer('2025-12-27', 'win'),
    answer('2025-12-21', 'win'),
    answer('2025-12-20', 'loss'),
  ])
  assert.equal(sample.start, '2025-12-28')
  assert.equal(sample.end, today)
  const { current, previous } = sample.summary
  assert.deepEqual([current.题数, current.答对, current.平盘], [2, 0, 1])
  assert.deepEqual([previous.题数, previous.答对, previous.平盘], [2, 2, 0])
  assert.equal(predict([answer('2025-12-27', 'win')]), undefined)
  assert.equal(predict([]), undefined)
  assert.equal(predict([answer('2025-12-32', 'win')]), undefined)
})

test('last N orders attempts by creation time, keeps repeats and an incomplete prior group without mutating history', () => {
  const rows = Object.freeze([
    answer(today, 'loss', { created: 10 }),
    answer('2026-01-04', 'win', { created: 40 }),
    answer(today, 'win', { created: 30 }),
    answer('2025-12-01', 'loss', { created: 1 }),
    answer(today, 'win', { created: 20 }),
  ])
  const { start, end, summary } = predict(rows, last(2))
  assert.deepEqual([start, end], [today, today])
  assert.equal(summary.firstOnly, false)
  assert.deepEqual([summary.current.题数, summary.current.答对, summary.previous.答对], [2, 2, 0])
  assert.equal(predict(rows, last(3)).summary.previous.题数, 1)
  const all = predict(rows, last(20))
  assert.equal(all.start, '2025-12-01')
  assert.equal(all.summary.current.题数, 4)
  assert.equal('previous' in all.summary, false)
  for (const count of [0, -1, 1.25, '1', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(predict(rows, last(count)), undefined)
  }
  assert.equal(predict([], last(1)), undefined)
})

test('last N displays the range of logged local days even after a time zone change', () => {
  const rows = [
    answer('2026-01-02', 'win', { created: 3 }),
    answer(today, 'loss', { created: 2 }),
    answer('2026-01-01', 'loss', { created: 1 }),
  ]
  const { start, end, summary } = predict(rows, last(2))
  assert.deepEqual([start, end, summary.current.答对], ['2026-01-02', today, 1])
})

test('prediction summary excludes flats from groups and calibration, counts overlapping tags once and omits personal data', () => {
  const { summary } = predict([
    answer(today, 'win', { tags: ['均线趋势', '量价关系', '量价关系'] }),
    answer(today, 'loss', {
      direction: 'down', confidence: 70, tape: { board: 'index', theme: 'private-theme' },
    }),
    answer(today, 'flat', { horizon: 3, confidence: 100 }),
  ])
  assert.deepEqual(summary, {
    task: 'growth', mode: 'predict', period: 'week', firstOnly: false,
    current: {
      题数: 3, 答对: 1, 平盘: 1, 平均信心: 78, 高信心有效: 1, 高信心答对: 1,
      看涨有效: 1, 看涨答对: 1, 看跌有效: 1, 看跌答对: 0, '5日有效': 2, '5日答对': 1,
      放量突破有效: 1, 放量突破答对: 1, 沪深主板有效: 1, 沪深主板答对: 1, 指数有效: 1, 指数答对: 0,
      量价关系有效: 2, 量价关系答对: 1, 均线趋势有效: 1, 均线趋势答对: 1,
    },
  })
  assert.doesNotMatch(JSON.stringify(summary), /private|\d{4}-\d{2}-\d{2}/)
  const flat = predict([answer(today, 'flat')]).summary.current
  assert.deepEqual(flat, { 题数: 1, 答对: 0, 平盘: 1, 平均信心: 0, 高信心有效: 0, 高信心答对: 0 })
})

function walk(actions, future) {
  const bars = Array.from({ length: N }, () => ['', 100, 101, 99, 100, 100])
  for (const [open, close, volume = 100] of future) {
    bars.push(['', open, Math.max(open, close) + 1, Math.min(open, close) - 1, close, volume])
  }
  const decisions = actions.map((action) => typeof action === 'string'
    ? { action, note: 'private-note', ...(action === 'buy' && { stop: 3, take: 3 }) } : action)
  return { day: today, created: 1, decisions, summary: simulate({ bars }, decisions) }
}

test('walk counts one round per question, blocked attempts and first actionable triggers independently of terminal results', () => {
  const rows = [
    walk(['buy', 'buy', 'stop', 'stop', 'watch'], [[100, 100, 0], [100, 96], [95, 95, 0], [94, 95], [95, 96]]),
    walk(['buy', 'hold', 'take', 'buy', 'sell'], [[100, 106], [106, 107], [108, 108], [108, 109], [110, 110]]),
    walk(['watch', 'watch', 'watch', 'watch', 'buy'], [[100, 100], [100, 100], [100, 100], [100, 100], [100, 104]]),
    walk(Array(5).fill('watch'), Array(5).fill([100, 106])),
  ]
  const { summary } = growthSample({ mode: 'walk', rows }, true, week, today)
  assert.deepEqual(summary, {
    task: 'growth', mode: 'walk', period: 'week', firstOnly: true,
    current: {
      题数: 4, 有买入: 3, 期末持仓: 1, 盈利轮次: 2, 亏损轮次: 1, 买入未成交: 1,
      止损触线持有: 0, 止损触线离场: 1, 止损触线未成交: 1,
      止盈触线持有: 1, 止盈触线离场: 0, 止盈触线未成交: 0,
      主动卖出: 1, 止损: 2, 止盈: 1, 离场未成交: 1,
    },
  })
})

const observe = (action, choice) => ({
  action, note: 'private-close', feedback: { choice, reference: 'high', reason: 'private-opening' },
})

test('observation-only rounds never count as cash decisions or displace either last-N account period', () => {
  const prices = Array(5).fill([100, 106])
  const observed = walk(Array(5).fill(observe('watch', 'join')), prices)
  const idle = walk(Array(5).fill('watch'), prices)
  const entered = walk(['buy', 'hold', 'hold', 'hold', 'hold'], prices)
  assert.equal(growthSample({ mode: 'walk', rows: [observed] }, true, week, today), undefined)
  const rows = [entered, observed, idle, observed].map((row, created) => ({ ...row, created }))
  const { summary } = growthSample({ mode: 'walk', rows }, false, last(1), today)
  assert.equal(summary.current.题数, 1)
  assert.equal(summary.current.有买入, 0)
  assert.equal(summary.previous.有买入, 1)
  assert.equal(summary.previous.盈利轮次, 1)
})

test('opening choices are never trigger responses or extra fills and only aggregate metrics reach the AI bridge', async (t) => {
  const rows = [
    walk(['buy', observe('hold', 'pass'), 'stop', observe('watch', 'join'), 'watch'],
      [[100, 96], [96, 95], [94, 96], [96, 108], [108, 110]]),
    walk(['buy', observe('hold', 'wait'), 'hold', 'hold', 'hold'],
      [[100, 105], [105, 107], [107, 104], [104, 102], [102, 106]]),
  ]
  const { summary } = growthSample({ mode: 'walk', rows }, true, week, today)
  assert.deepEqual(summary.current, {
    题数: 2, 有买入: 2, 期末持仓: 1, 盈利轮次: 1, 亏损轮次: 1, 买入未成交: 0,
    止损触线持有: 0, 止损触线离场: 0, 止损触线未成交: 0,
    止盈触线持有: 0, 止盈触线离场: 0, 止盈触线未成交: 0,
    主动卖出: 0, 止损: 1, 止盈: 0, 离场未成交: 0,
  })
  const postMessage = t.mock.fn(async () => '本期复盘')
  globalThis.window = { webkit: { messageHandlers: { blindAI: { postMessage } } } }
  t.after(() => { delete globalThis.window })
  await requestGrowthReview({ provider: 'local', model: 'demo', apiKey: '' }, summary, new AbortController().signal)
  const { prompt } = postMessage.mock.calls[0].arguments[0]
  assert.deepEqual(JSON.parse(prompt), summary)
  assert.doesNotMatch(prompt, /private|choice|reference|feedback|note|reason/)
})

test('only integer metrics from the mode-specific allowlist can be restored or sent', () => {
  const m = predict([answer(today, 'win')]).summary.current
  assert.ok(validGrowthMetrics('predict', m))
  assert.ok(predictGroups.includes('K 线形态'))
  assert.equal(validGrowthMetrics('walk', m), false)
  for (const invalid of [null, {}, { ...m, 题数: 0 }, { ...m, 未知有效: 1 }, { ...m, 期末持仓: 1 },
    { ...m, 答对: -1 }, { ...m, 答对: 1.2 }, { ...m, 答对: '1' }, { ...m, 答对: 1_000_001 }]) {
    assert.equal(validGrowthMetrics('predict', invalid), false)
  }
})
