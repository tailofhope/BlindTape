import assert from 'node:assert/strict'
import test from 'node:test'
import bank from '../src/data/cases.json' with { type: 'json' }
import market from '../src/data/market.json' with { type: 'json' }
import { N, horizons, signed } from '../src/engine.ts'
import { estimatedLimitUp } from '../src/limitUp.ts'
import { contextMetrics } from '../src/market.ts'
import { quotes } from '../src/quotes.ts'
import { analyze } from '../src/review.ts'

const days = Object.keys(market).sort()
const dayIndex = new Map(days.map((day, i) => [day, i]))
const volumeByDay = days.map((day) => market[day][0] + market[day][3])
const meanAt = (values, i, n) => values.slice(i - n + 1, i + 1).reduce((sum, v) => sum + v, 0) / n
const percent = (value, base) => ((value - base) * 100) / base

function near(value, expected, tolerance = 1e-9) {
  assert.ok(Number.isFinite(value) && Math.abs(value - expected) <= tolerance, `${value} vs ${expected}`)
}

test('limit-up estimates follow the board and session date, including the ChiNext switch', () => {
  const hit = (board, close, date = '2024-04-01') =>
    estimatedLimitUp({ kind: 'stock', board }, [date, 10, close, 10, close, 100], 10)
  assert.ok(hit('main', 11))
  assert.ok(!hit('main', 12))
  assert.ok(hit('chinext', 11, '2020-08-21'))
  assert.ok(!hit('chinext', 11, '2020-08-24'))
  assert.ok(hit('chinext', 12, '2020-08-24'))
  assert.ok(hit('star', 12))
  assert.ok(!hit('star', 11))
  assert.ok(hit('bse', 13))
  assert.ok(!hit('bse', 12))
  assert.ok(!hit('index', 11))
})

test('limit-up requires a traded close at the high compatible with the tick size', () => {
  const stock = { kind: 'stock', board: 'main' }
  const day = '2024-04-01'
  assert.ok(estimatedLimitUp(stock, [day, 11, 11, 11, 11, 100], 10))
  assert.ok(!estimatedLimitUp(stock, [day, 11, 11, 11, 11, 0], 10))
  assert.ok(!estimatedLimitUp(stock, [day, 10, 11, 10, 10.99, 100], 10))
  assert.ok(!estimatedLimitUp(stock, [day, 10, 10.99, 10, 10.99, 100], 10))
  assert.ok(estimatedLimitUp(stock, [day, 3.45, 3.8, 3.4, 3.8, 100], 3.45))
  assert.ok(estimatedLimitUp({ ...stock, board: 'bse' }, [day, 6.06, 7.87, 6, 7.87, 100], 6.06))
})

test('adjusted limit-up estimates use the warmup close and only revealed sessions', () => {
  const first = bank.find((t) => t.symbol === '002371' && t.bars[0][0] === '2020-01-13')
  assert.ok(quotes(first, 0).sessions[0].limitUp)
  const tape = bank.find((t) => t.symbol === '920533' && t.bars[N][0] === '2024-11-06')
  const before = quotes(tape, 0).sessions
  // The earlier +29.92% session closed at its high, one tick below the cap.
  assert.equal(before[tape.bars.findIndex(([day]) => day === '2024-09-30')].limitUp, false)
  assert.equal(before[N], undefined)
  assert.equal(quotes(tape, 1).sessions[N].limitUp, true)
})

test('the 2026 round appends complete, distinct judgment days and preserves the earlier deck', () => {
  assert.equal(bank.length, 1290)
  assert.ok(bank.slice(0, 1080).every((item) => item.bars.at(-1)[0] < '2026-01-01'))
  const extra = bank.slice(1080)
  const cuts = extra.map((item) => item.bars[N - 1][0]).sort()
  assert.equal(new Set(cuts).size, 210)
  assert.equal(cuts[0], '2026-01-05')
  assert.equal(cuts.at(-1), '2026-12-04')
  assert.equal(days.at(-1), '2026-12-18')
  assert.equal(new Set(extra.map((item) => item.board)).size, 5)
  for (const tape of extra) {
    const i = dayIndex.get(tape.bars[N - 1][0])
    assert.deepEqual(tape.bars.map((b) => b[0]), days.slice(i - N + 1, i + 11))
  }
})

test('quotes use prior closes, prior five volumes and current-inclusive rolling averages from bar one', () => {
  for (const tape of bank) {
    const q = quotes(tape, 10)
    const closes = [...tape.warmup, ...tape.bars.map((b) => b[4])]
    const volumes = [...tape.warmupVolume, ...tape.bars.map((b) => b[5])]
    const scale = 100 / tape.bars[0][4]
    assert.equal(tape.warmup.length, 59)
    assert.equal(tape.warmupVolume.length, 5)
    assert.deepEqual(q.ma.map((m) => m.n), [5, 10, 20, 60])
    for (const [i, [, open, high, low, close, volume]] of tape.bars.entries()) {
      const j = tape.warmup.length + i
      const k = tape.warmupVolume.length + i
      const prev = closes[j - 1]
      const row = q.sessions[i]
      assert.equal(q.bars[i][0], '')
      near(q.bars[i][1], open * scale)
      near(q.bars[i][2], high * scale)
      near(q.bars[i][3], low * scale)
      near(q.bars[i][4], close * scale)
      near(q.prices[i], close * scale)
      near(row.prev, prev * scale)
      near(row.delta, (close - prev) * scale)
      near(row.percent, percent(close, prev))
      near(row.fiveDay, percent(close, closes[j - 5]))
      near(row.amplitude, ((high - low) * 100) / prev)
      for (const { n, values } of q.ma) near(values[i], meanAt(closes, j, n) * scale)
      assert.equal(q.volume[i], volume)
      near(q.vol5[i], meanAt(volumes, k, 5))
      near(row.volumeRatio, volume / meanAt(volumes, k - 1, 5))
    }
  }
})

test('SH and SZ volumes, prior-day changes and rolling averages follow the actual market calendar', () => {
  for (const tape of bank) {
    const q = quotes(tape, 10)
    for (const [i, [date]] of tape.bars.entries()) {
      const j = dayIndex.get(date)
      const [shVol, sh, sz, szVol] = market[date]
      const prev = market[days[j - 1]]
      assert.deepEqual(q.market[i], { shVol, sh, sz, szVol, volume: shVol + szVol })
      assert.equal(q.marketVolume[i], shVol + szVol)
      near(q.market5[i], meanAt(volumeByDay, j, 5))
      near(q.sessions[i].shChange, percent(sh, prev[1]))
      near(q.sessions[i].szChange, percent(sz, prev[2]))
    }
    const t = N - 1
    const now = q.market[t]
    const past = q.market[t - 5]
    assert.deepEqual(contextMetrics(tape).metrics, {
      大盘量相对此前5日均量: (q.marketVolume[t] / q.market5[t - 1]).toFixed(2) + ' 倍',
      上证近5日涨跌幅: signed((now.sh / past.sh - 1) * 100),
      深成近5日涨跌幅: signed((now.sz / past.sz - 1) * 100),
    })
  }
})

test('MACD and RSI match an independent recurrence on unscaled pre-window and visible closes', () => {
  for (const tape of bank) {
    const q = quotes(tape, 10)
    const prices = [...tape.warmup, ...tape.bars.map((b) => b[4])]
    const scale = 100 / tape.bars[0][4]
    let fast = prices[0]
    let slow = prices[0]
    let signal = 0
    let gains = 0
    let losses = 0
    for (let j = 1; j < prices.length; j++) {
      const price = prices[j]
      fast = (11 * fast + 2 * price) / 13
      slow = (25 * slow + 2 * price) / 27
      const dif = fast - slow
      signal = (4 * signal + dif) / 5
      const move = price - prices[j - 1]
      const decay = j > 14 ? 13 / 14 : 1
      gains = gains * decay + Math.max(move, 0)
      losses = losses * decay + Math.max(-move, 0)
      const i = j - tape.warmup.length
      if (i < 0) continue
      near(q.dif[i], dif * scale)
      near(q.dea[i], signal * scale)
      near(q.macd[i], 2 * (dif - signal) * scale)
      near(q.rsi[i], gains + losses ? (100 * gains) / (gains + losses) : 50)
    }
  }
})

test('each daily reveal is a stable prefix and never reads a future bar', () => {
  for (const tape of bank) {
    const full = quotes(tape, 10)
    for (let horizon = 0; horizon <= 10; horizon++) {
      const count = N + horizon
      const bars = tape.bars.slice(0, count)
      for (let i = count; i < tape.bars.length; i++) {
        Object.defineProperty(bars, i, {
          get: () => assert.fail(`Read unrevealed bar at index ${i}`),
        })
      }
      const q = quotes({ ...tape, bars }, horizon)
      assert.equal(q.bars.length, count)
      for (const [key, series] of Object.entries(full)) {
        const expected =
          key === 'ma'
            ? series.map(({ n, values }) => ({ n, values: values.slice(0, count) }))
            : series.slice(0, count)
        assert.deepEqual(q[key], expected, `${key} changed after revealing T+${horizon}`)
      }
    }
  }
})

function displayedPercent(text, expected) {
  if (text.startsWith('微')) {
    assert.ok(Math.abs(expected) < 0.005)
    assert.equal(text[1], expected < 0 ? '跌' : '涨')
  } else {
    near(Number.parseFloat(text), expected, 0.005000001)
  }
}

test('review metrics use the same T and T+horizon readings as the chart', () => {
  const t = N - 1
  for (const tape of bank) {
    const q = quotes(tape, 10)
    const [ma5, , ma20] = q.ma.map((m) => m.values)
    for (const horizon of horizons) {
      const { metrics } = analyze(tape.bars, horizon, 'up', ['技术指标'], tape.warmup)
      assert.equal(metrics.RSI14, q.rsi[t].toFixed(1))
      assert.equal(metrics.MACD柱, q.macd[t] > 0 ? '为正' : q.macd[t] < 0 ? '为负' : '为零')
      assert.equal(metrics.判断日量相对此前5日均量, q.sessions[t].volumeRatio.toFixed(2) + ' 倍')
      displayedPercent(metrics.判断日涨跌幅, q.sessions[t].percent)
      displayedPercent(metrics.近5日涨跌幅, q.sessions[t].fiveDay)
      displayedPercent(metrics.收盘相对MA5, percent(q.prices[t], ma5[t]))
      displayedPercent(metrics.收盘相对MA20, percent(q.prices[t], ma20[t]))
      displayedPercent(metrics.MA5日变动, percent(ma5[t], ma5[t - 1]))
      displayedPercent(metrics.期末涨跌幅, percent(q.prices[t + horizon], q.prices[t]))
    }
  }
})

test('a BSE tape crossing the symbol change keeps its own volume separate from the SH/SZ benchmark', () => {
  const date = '2025-10-09'
  const tape = bank.find((t) => t.symbol === '920491' && t.bars.some((b) => b[0] === date))
  assert.equal(tape.board, 'bse')
  assert.equal(tape.legacySymbol, '832491')
  const i = tape.bars.findIndex((b) => b[0] === date)
  assert.ok(i > 0 && i < N)
  const q = quotes(tape, 10)
  assert.equal(q.volume[i], 57960)
  assert.equal(q.marketVolume[i], market[date][0] + market[date][3])
})
