import test from 'node:test'
import assert from 'node:assert/strict'
import bank from '../src/data/cases.json' with { type: 'json' }
import replays from '../src/data/replays.json' with { type: 'json' }
import data from '../src/data/oneMinute.json' with { type: 'json' }
import older from '../src/data/intraday.json' with { type: 'json' }
import { N } from '../src/engine.ts'
import { hasFullReplay } from '../src/drills.ts'
import { closingTick, minuteTime, replayInterval, visibleMinutes } from '../src/intraday.ts'
import { formingBar } from '../src/liveQuote.ts'
import { rawPrice } from '../src/lots.ts'
import { decisionFrom, liveReading, simulate, startWalk, validWalkDraft } from '../src/walk.ts'

const pool = [...bank, ...replays].filter(hasFullReplay)
const tape = pool.find(t => t.symbol === '688017' && t.bars[N][0] === '2026-10-27')
const [date, opening] = tape.bars[N]
const buy = tick => ({ action: 'buy', lots: 1, tick })
const current = (tick, fills = []) => ({ interval: 1, tick, fills })
const initial = simulate(tape, [])

test('all ten sessions of every exercise have 240 genuine minute prints, agreeing at settlement', () => {
  assert.equal(pool.length, 726)
  for (const t of pool) {
    for (const [day, open, , , close, dailyLots] of t.bars.slice(N, N + 10)) {
      assert.equal(replayInterval(t.symbol, day), 1)
      const { prices, volumes } = visibleMinutes(t.symbol, day, open, 240, 1)
      assert.equal(prices.length, 241)
      assert.equal(volumes.length, 240)
      assert.ok(volumes.every(v => v >= 0 && Number.isFinite(v)))
      assert.ok(prices.every(v => v > 0 && Number.isFinite(v)))
      assert.equal(rawPrice(t.symbol, day, open, prices[240]), rawPrice(t.symbol, day, open, close))
      assert.ok(Math.abs(volumes.reduce((sum, n) => sum + n, 0) / dailyLots - 1) <= .02)
      if (data[t.symbol][day][2] === 'tdx') continue
      const [oldPrices, shares] = older[t.symbol][day]
      for (let i = 0; i < 48; i++) {
        const end = 5 * (i + 1)
        assert.equal(rawPrice(t.symbol, day, open, prices[end]), rawPrice(t.symbol, day, open, oldPrices[i]))
        assert.equal(volumes.slice(end - 5, end).reduce((sum, n) => sum + Math.round(n * 100), 0), shares[i])
      }
    }
  }
})

test('one minute advances across lunch, retains 5-minute clocks, and refuses invalid periods', () => {
  assert.equal(closingTick(1), 240)
  assert.equal(closingTick(), 48)
  assert.deepEqual([0, 1, 48, 120, 121, 239, 240].map(t => minuteTime(t, 1)),
    ['09:30', '09:31', '10:18', '11:30', '13:01', '14:59', '15:00'])
  assert.equal(minuteTime(1), '09:35')
  assert.equal(minuteTime(48), '15:00')
  for (const [interval, tick] of [[1, 241], [5, 49], [1, -1], [2, 4], [0, 0], ['1', 10], [1, .5]]) {
    assert.throws(() => visibleMinutes(tape.symbol, date, opening, tick, interval))
    assert.equal(validWalkDraft(tape, { ...startWalk(5), live: { interval, tick, fills: [] } }), false)
  }
})

test('09:31 uses its actual price and volume, with no 09:35 wick or duplicate opening volume', () => {
  const guard = new Proxy(tape.bars[N], { get(row, name) {
    assert.ok(name === '0' || name === '1', 'only date and open are known')
    return row[name]
  } })
  const blind = { ...tape, bars: [...tape.bars.slice(0, N), guard] }
  const { symbol } = tape
  const unadjust = p => rawPrice(symbol, date, opening, p)
  const view = tick => {
    const state = liveReading(blind, 0, current(tick), initial)
    const { bar } = formingBar(blind, 0, state.prices, state.quote.volume, 1)
    return [state.quote.price, state.quote.volume, unadjust(bar[2]), unadjust(bar[3])]
  }
  assert.deepEqual(view(0), [281.08, 1181.45, 281.08, 281.08])
  assert.deepEqual(view(1), [285.89, 6371.84, 285.89, 281.08])
  assert.deepEqual(view(2), [285.84, 9333.08, 285.89, 281.08])
  assert.deepEqual(view(5), [285.85, 15786.75, 288.68, 281])
  assert.equal(liveReading(blind, 0, { tick: 1, fills: [] }, initial).quote.price, 285.85)
})

test('adjacent minute trades restore, settle once, and retain local clocks in mixed history', () => {
  const fills = [buy(1), buy(2)]
  const draft = { ...startWalk(5), live: current(48, fills) }
  assert.ok(validWalkDraft(tape, JSON.parse(JSON.stringify(draft))))
  assert.equal(decisionFrom(draft, initial), undefined)
  assert.equal(decisionFrom({ ...draft, live: { tick: 48, fills: [] } }, initial).interval, undefined)
  const decision = decisionFrom({ ...draft, live: current(240, fills) }, initial)
  assert.equal(decision.interval, 1)
  const legacySale = { action: 'sell', note: '', fills: [{ action: 'sell', tick: 1, lots: 1 }] }
  const result = simulate(tape, [decision, legacySale])
  assert.deepEqual(result.trades.map(t => minuteTime(t.tick, t.interval)), ['09:31', '09:32', '09:35'])
  assert.deepEqual(result.trades.slice(0, 2).map(t => t.yuan), [285.89, 285.84])
  assert.equal(result.account.lots, 1)
  for (const invalid of [[buy(1), buy(1)], [buy(238)], [buy(240)]]) {
    assert.throws(() => simulate(tape, [{ ...decision, fills: invalid }]))
  }
  assert.throws(() => liveReading(tape, 0, current(1, [buy(2)]), initial))
  assert.throws(() => liveReading(tape, 0, current(2, [buy(1), { action: 'sell', tick: 2, lots: 1 }]), initial))
})
