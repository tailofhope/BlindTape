import assert from 'node:assert/strict'
import test from 'node:test'
import { analyze } from '../src/review.ts'

const day = (close, volume = 20) => ['2000-01-01', close, close + 2, close - 2, close, volume]
const sample = () => Array.from({ length: 70 }, () => day(100))

test('only the first 60 bars affect the setup, only the selected horizon affects validation', () => {
  const bars = sample()
  const review = () => analyze(bars, 3, 'down', ['量价关系'])
  const original = review()
  bars[63] = day(125, 1000)
  assert.deepEqual(review(), original)
  bars[62] = day(90)
  assert.equal(review().before, original.before)
  assert.equal(review().metrics.期末涨跌幅, '-10.00%')
  assert.throws(() => analyze(bars.slice(0, 62), 3, 'up', []), RangeError)
  assert.throws(() => analyze(bars, 0, 'up', []), RangeError)
})

test('the observed close and volume do not enter their own 20-day and 5-day reference windows', () => {
  const bars = sample()
  bars[38] = day(120)
  bars[53] = day(100, 500)
  bars[59] = day(105, 40)
  bars[60] = day(106, 21)
  bars[61] = day(104, 30)
  bars[62] = day(105, 20)
  const breakout = analyze(bars, 3, 'up', ['突破回踩', '均线趋势'])
  assert.match(breakout.before, /突破此前 20 日高点.*2\.00 倍/)
  assert.match(breakout.lesson, /3 日收盘均高于原区间上沿/)
  const volume = analyze(bars, 3, 'up', ['量价关系'])
  assert.match(volume.lesson, /3 日有 1 日出现“上涨且成交量/)
  assert.match(volume.lesson, /下跌日的平均成交量为同一基准的 1\.50 倍/)
})

test('distinguishes an intraday spike from a close outside the range', () => {
  const bars = sample()
  bars[59] = ['', 100, 104, 99, 101, 50]
  bars[60] = day(101.5)
  const result = analyze(bars, 1, 'up', [])
  assert.match(result.before, /盘中冲过.*回落至区间内/)
  assert.match(result.lesson, /方向正确，但次日收盘未高于原区间上沿/)
  assert.match(result.after, /次日开盘.*收盘 \+0\.50%/)
})

test('uses the judgment close for all extrema, preserving order without inventing intraday sequencing', () => {
  const bars = sample()
  bars[60] = day(96)
  bars[61] = day(108)
  bars[62] = day(103)
  const result = () => analyze(bars, 3, 'down', ['支撑压力'])
  assert.match(result().after, /第 1 日最低 -6\.00%，第 2 日最高 \+10\.00%，期末收盘 \+3\.00%/)
  bars[61][3] = 90
  assert.match(result().after, /均出现在第 2 日/)
})

test('checks closes against each day’s rolling MA5, including the current close', () => {
  const bars = sample()
  bars.splice(60, 5, ...[103, 102, 101, 100, 99].map((v) => day(v)))
  assert.match(analyze(bars, 5, 'up', ['均线趋势']).lesson, /5 日有 2 日收盘高于当天 MA5/)
  assert.match(analyze(bars, 5, 'down', ['均线趋势']).lesson, /5 日有 3 日收盘低于当天 MA5/)
})

test('flat candles, no volume, and flat RSI have defined neutral descriptions', () => {
  const bars = Array.from({ length: 70 }, () => ['', 10.1, 10.1, 10.1, 10.1, 0])
  const review = (tag) => analyze(bars, 10, 'up', [tag])
  assert.match(review('量价关系').before, /无法比较/)
  assert.match(review('K 线形态').before, /没有实体和影线/)
  assert.match(review('技术指标').before, /RSI\(14\) 为 50\.0/)
  assert.doesNotMatch(JSON.stringify(review('均线趋势')), /NaN|Infinity|undefined|方向正确/)
})

test('59 earlier closes seed RSI and MACD without changing the visible price or volume windows', () => {
  const bars = sample()
  const cold = analyze(bars, 3, 'up', ['技术指标'])
  assert.deepEqual(cold, analyze(bars, 3, 'up', ['技术指标'], []))
  const falling = Array.from({ length: 59 }, (_, i) => 159 - i)
  const warm = analyze(bars, 3, 'up', ['技术指标'], falling)
  // The visible closes are flat. Earlier losses keep RSI at zero, but the MACD histogram
  // is positive as the two EMAs converge. No day confirms both bearish indicators.
  assert.deepEqual(warm.metrics, { ...cold.metrics, RSI14: '0.0', MACD柱: '为正' })
  assert.match(warm.before, /RSI\(14\) 为 0\.0，MACD 柱为正/)
  assert.match(analyze(bars, 3, 'down', ['技术指标'], falling).lesson, /3 日均未出现/)
})

test('post-judgment checks use the warmed RSI and histogram only on T+1 through the selected horizon', () => {
  for (const direction of ['up', 'down']) {
    const sign = direction === 'up' ? 1 : -1
    const warmup = Array.from({ length: 59 }, (_, i) => 100 + sign * (59 - i))
    const bars = sample()
    bars.splice(60, 3, ...[0.1, 0.2, 0.3].map((move) => day(100 + sign * move)))
    const review = () => analyze(bars, 3, direction, ['技术指标'], warmup)
    const result = review()
    // RSI crosses 50 on T+2. Starting without warm-up would count all three days.
    assert.match(result.lesson, /3 日有 2 日出现/)
    assert.equal(result.metrics.MACD柱, sign === 1 ? '为正' : '为负')
    bars[63] = day(1000)
    assert.deepEqual(review(), result)
    bars[60] = day(100 - sign * 20)
    assert.equal(review().before, result.before)
    assert.notEqual(review().lesson, result.lesson)
  }
})

test('analysis never includes dates, private text, absolute prices or raw volumes', () => {
  const bars = Array.from({ length: 70 }, () => day(7412.35, 7654321))
  const result = analyze(bars, 1, 'up', ['private free text', 'K 线形态'])
  assert.equal(result.metrics.复盘重点, 'K 线形态')
  assert.ok(Object.values(result.metrics).every((x) => typeof x === 'string'))
  assert.doesNotMatch(JSON.stringify(result), /2000-01-01|private|7412|7654321/)
})
