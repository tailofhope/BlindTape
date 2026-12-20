import assert from 'node:assert/strict'
import test from 'node:test'
import { auctionAt, hasIntraday, intradayAt } from '../src/intraday.ts'
import bank from '../src/data/cases.json' with { type: 'json' }
import replays from '../src/data/replays.json' with { type: 'json' }
import snapshot from '../src/data/intraday.json' with { type: 'json' }
import comparisons from '../src/data/comparison.json' with { type: 'json' }
import market from '../src/data/market.json' with { type: 'json' }

test('each available intraday path is a complete, dated 48-step session on the daily price scale', () => {
  const sessions = Object.keys(market).sort()
  const prices = new Map()
  for (const tape of [...bank, ...replays]) {
    if (tape.kind !== 'stock') continue
    for (const [date, ...bar] of tape.bars) prices.set(tape.symbol + date, bar)
  }
  for (const [date, , candidates] of comparisons.groups) {
    const start = sessions.indexOf(date)
    for (const [symbol, , , bars] of candidates) {
      bars.forEach((bar, i) => prices.set(symbol + sessions[start - 59 + i], bar))
    }
  }
  let checked = 0, matched = 0
  for (const [symbol, group] of Object.entries(snapshot)) {
    for (const [date, [closes, shares, auctionShares]] of Object.entries(group)) {
      const label = symbol + ' ' + date
      const path = intradayAt(symbol, date)
      assert.equal(hasIntraday(symbol, date), true)
      assert.equal(auctionAt(symbol, date), path.auctionLots)
      assert.equal(path.prices.length, 48)
      assert.equal(path.volumes.length, 48)
      assert.ok(path.prices.every((p, i) => Number.isFinite(p) && p > 0 && p === closes[i]), label)
      assert.ok(shares.every(n => Number.isInteger(n) && n >= 0), label)
      assert.ok(path.volumes.every((v, i) => v === shares[i] / 100), label)
      assert.equal(path.auctionLots, auctionShares === undefined ? undefined : auctionShares / 100, label)
      if (auctionShares !== undefined) {
        assert.ok(path.auctionLots > 0 && path.auctionLots <= path.volumes[0])
      }
      checked++
      // The snapshot also contains days outside any exercise. replay_cases.py
      // verifies those against the full daily archive during the offline build.
      const bar = prices.get(symbol + date)
      if (!bar) continue
      const [, high, low, close, lots] = bar
      assert.ok(path.prices.every(p => p >= low - 0.00015 && p <= high + 0.00015), label)
      assert.equal(path.prices.at(-1), close, label)
      assert.ok(Math.abs(path.volumes.reduce((a, b) => a + b) / lots - 1) <= 0.02, label)
      matched++
    }
  }
  assert.equal(checked, 9164)
  assert.equal(matched, 8391)
})

test('stock and comparison paths are joined by the actual trading day, including weekends', () => {
  const nextDays = bank.filter(t => t.kind === 'stock').map(t => intradayAt(t.symbol, t.bars[60][0]))
  assert.equal(nextDays.filter(Boolean).length, 77)
  assert.equal(nextDays.filter(s => s?.auctionLots != null).length, 5)
  assert.equal(replays.filter(t => auctionAt(t.symbol, t.bars[60][0]) !== undefined).length, 3)
  const dates = Object.keys(market).sort()
  const full = comparisons.groups.filter(([day, , trio]) => {
    const start = dates.indexOf(day)
    return trio.every(([symbol]) => dates.slice(start, start + 4).every(d => hasIntraday(symbol, d)))
  })
  assert.equal(full.length, 16)
  const [, , trio] = comparisons.groups.find(([day]) => day === '2026-11-27')
  const opening = { '688223': 7510.70, '688008': 6037.14, '688017': 1104.85 }
  for (const [symbol, , , bars] of trio) {
    const monday = intradayAt(symbol, '2026-11-30')
    assert.equal(monday.auctionLots, opening[symbol])
    assert.equal(monday.prices.at(-1), bars[60][3])
    assert.equal(intradayAt(symbol, '2026-11-28'), undefined)
  }
})

test('09:25 lots come from the opening tick, never the entire first five minutes', () => {
  const last = intradayAt('601318', '2026-12-18')
  assert.equal(last.auctionLots, 2300)
  assert.ok(last.volumes[0] > last.auctionLots)
  const earlier = intradayAt('601318', '2026-12-11')
  assert.equal(earlier.auctionLots, 15979)
  const unknown = intradayAt('300394', '2026-10-28')
  assert.ok(unknown)
  assert.equal(unknown.auctionLots, undefined)
})

test('unknown paths stay missing and callers cannot change a subsequent replay', () => {
  assert.equal(intradayAt('000000', '2026-12-18'), undefined)
  assert.equal(intradayAt('601318', '2026-12-19'), undefined)
  assert.equal(intradayAt('601318', 'constructor'), undefined)
  assert.equal(intradayAt('__proto__', '2026-12-18'), undefined)
  assert.equal(hasIntraday('601318', 'constructor'), false)
  assert.equal(auctionAt('__proto__', '2026-12-18'), undefined)
  const sample = intradayAt('601318', '2026-12-18')
  sample.prices.length = sample.volumes.length = 1
  const fresh = intradayAt('601318', '2026-12-18')
  assert.equal(fresh.prices.length, 48)
  assert.equal(fresh.volumes.length, 48)
})
