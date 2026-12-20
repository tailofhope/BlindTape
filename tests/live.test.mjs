import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import bank from '../src/data/cases.json' with { type: 'json' }
import replays from '../src/data/replays.json' with { type: 'json' }
import market from '../src/data/market.json' with { type: 'json' }
import minutes from '../src/data/intraday.json' with { type: 'json' }
import { N, inProgress } from '../src/engine.ts'
import { hasFullReplay, drillPools } from '../src/drills.ts'
import { minuteTime, visibleMinutes } from '../src/intraday.ts'
import { bearishWalk, decisionFrom, liveReading, simulate, skipDay, startWalk, validWalkDraft, walkRows } from '../src/walk.ts'

const combined = [...bank, ...replays]
const pool = combined.filter(hasFullReplay)
const t = pool[0]
const buy = tick => ({ action: 'buy', tick })
const sell = tick => ({ action: 'sell', tick })
const draft = (decisions, tick, ...fills) => ({ ...startWalk(10), decisions, live: { tick, fills } })
const day = (action, ...fills) => ({ action, fills, note: '' })
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + ' != ' + b)

test('the extended deck has stable symbol and decision date IDs, with disjoint ten-day answers per stock', () => {
  assert.equal(bank.filter(hasFullReplay).length, 67)
  assert.equal(replays.length, 659)
  assert.equal(pool.length, 726)
  assert.equal(new Set(combined.map(t => t.id)).size, combined.length)
  for (const t of replays) {
    const prefix = t.board === 'bse' ? 'bj' : t.symbol.startsWith('6') ? 'sh' : 'sz'
    const id = createHash('sha256').update('blind-tape/' + prefix + t.symbol + '/' + t.bars[N - 1][0]).digest('hex').slice(0, 12)
    assert.equal(t.id, id)
    assert.ok(hasFullReplay(t), t.id)
    assert.equal(t.warmup.length, 59)
    assert.equal(t.warmupVolume.length, 5)
  }
  const dates = Object.keys(market).sort()
  const occupied = new Set()
  for (const t of pool) {
    const first = dates.indexOf(t.bars[N - 1][0]) + 1
    assert.ok(first > 0, t.id)
    const answer = t.bars.slice(N).map(b => b[0])
    assert.equal(answer.length, 10)
    assert.deepEqual(answer, dates.slice(first, first + 10), t.id)
    for (const date of answer) {
      const key = t.symbol + '/' + date
      assert.ok(!occupied.has(key), 'overlapping answer ' + key)
      occupied.add(key)
    }
  }
  assert.equal(occupied.size, 7260)
})

test('the daily replay pool has complete trading days, with no lunch or synthetic bars', () => {
  assert.deepEqual(drillPools(combined, true).minute, pool)
  for (const [mode, cases] of Object.entries(drillPools(pool))) {
    assert.ok(cases.length > 0, mode + ' needs a playable sample')
  }
  assert.equal(drillPools(combined).minute.length, 736)
  assert.deepEqual([0, 1, 24, 25, 47, 48].map(tick => minuteTime(tick)), ['09:30', '09:35', '11:30', '13:05', '14:55', '15:00'])
  for (const t of pool) {
    for (let d = 0; d < 10; d++) {
      const [date, open, high, low, close, lots] = t.bars[N + d]
      const session = visibleMinutes(t.symbol, date, open, 48)
      assert.equal(session.prices.length, 49)
      assert.equal(session.volumes.length, 48)
      assert.equal(session.prices[0], open)
      assert.equal(session.prices[48], close)
      assert.ok(session.prices.every(p => p >= low - .00015 && p <= high + .00015), t.id + ' ' + date)
      assert.ok(Math.abs(session.volumes.reduce((a, b) => a + b) / lots - 1) <= .02, t.id + ' ' + date)
    }
  }
})

test('skipping from the daily plan records no orders, preserves notes and carries any position', () => {
  const initialSummary = simulate({ ...t, bars: t.bars.slice(0, N) }, [])
  assert.deepEqual(skipDay(startWalk(), initialSummary), day('watch'))
  const initial = { ...startWalk(), note: '  量能不足，继续观察  ' }
  const skipped = skipDay(initial, initialSummary)
  assert.deepEqual(skipped, { action: 'watch', fills: [], note: '量能不足，继续观察' })
  const afterSkip = simulate(t, [skipped])
  assert.equal(afterSkip.holding, false)
  assert.equal(afterSkip.change, 0)
  assert.deepEqual(afterSkip.trades, [])

  const watching = { ...startWalk(), decisions: [skipped], note: '  观察突破后的承接  ' }
  const resume = { ...watching, live: { tick: 0, fills: [] } }
  assert.ok(validWalkDraft(t, JSON.parse(JSON.stringify(resume))))
  assert.equal(decisionFrom(resume, afterSkip), undefined)
  const noTrade = decisionFrom({ ...resume, live: { tick: 48, fills: [] } }, afterSkip)
  assert.deepEqual(noTrade, { action: 'watch', fills: [], note: '观察突破后的承接' })
  const entered = decisionFrom({ ...resume, live: { tick: 48, fills: [buy(0)] } }, afterSkip)
  assert.deepEqual(entered, { action: 'buy', fills: [buy(0)], note: '观察突破后的承接' })
  const prior = [skipped, entered]
  const holding = simulate(t, prior)
  const held = skipDay({ ...startWalk(), decisions: prior, note: '  继续持有 ' }, holding)
  assert.deepEqual(held, { action: 'hold', fills: [], note: '继续持有' })
  const decisions = [...prior, held]
  assert.ok(validWalkDraft(t, { ...startWalk(), decisions }))
  const closed = simulate(t, decisions)
  assert.deepEqual(closed.trades, holding.trades)
  assert.equal(closed.holding, true)
  near(closed.change, (t.bars[N + 2][4] / t.bars[N + 1][1] - 1) * 100)
})

test('skipping to the end after a lot sale preserves the ledger and each replay clock', () => {
  const draft = { ...startWalk(), decisions: [day('buy', { ...buy(0), lots: 1 })] }
  assert.equal(bearishWalk(t, draft, simulate(t, draft.decisions), true), undefined)
  draft.decisions.push(day('sell', { ...sell(0), lots: 1 }))
  const before = simulate(t, draft.decisions)
  const call = bearishWalk(t, draft, before, true)
  assert.ok(call.decisions.slice(2).every(d => d.interval === 1 && d.fills.length === 0))
  const after = simulate(t, call.decisions)
  assert.deepEqual(after.trades, before.trades)
  assert.equal(after.account.profit, before.account.profit)
  assert.equal(after.change, before.change)
  assert.equal(after.holding, false)
})

test('opening, cursor, scales and fills do not read future samples or the current daily answer', () => {
  const [date, open] = t.bars[N]
  const samples = minutes[t.symbol][date]
  const guard = array => new Proxy(array, { get(a, key, receiver) {
    if (typeof key === 'string' && /^\d+$/.test(key)) assert.ok(+key < 3)
    return Reflect.get(a, key, receiver)
  } })
  const bars = t.bars.slice(0, N)
  bars.push(new Proxy([date, open], { get(a, k) {
    assert.ok(k === '0' || k === '1')
    return a[k]
  } }))
  const safe = { ...t, bars }
  try {
    minutes[t.symbol][date] = [guard(samples[0]), guard(samples[1])]
    const seen = liveReading(safe, 0, { tick: 3, fills: [buy(1)] }, simulate(safe, []))
    assert.deepEqual(seen.prices, [open, ...samples[0].slice(0, 3)])
    assert.deepEqual(seen.volumes, samples[1].slice(0, 3).map(n => n / 100))
    near(seen.floating, (samples[0][2] / samples[0][0] - 1) * 100)
    near(seen.change, seen.floating)
    assert.equal(decisionFrom(draft([], 3, buy(1)), simulate(safe, [])), undefined)
  } finally {
    minutes[t.symbol][date] = samples
  }
})

test('live and settled percentage returns agree at every close, including an overnight exit and later re-entry', () => {
  const decisions = []
  const sessions = [[buy(1)], [sell(1), buy(2)], [], [sell(0)], [], [buy(0)], [], [], [], []]
  for (const [index, fills] of sessions.entries()) {
    const summary = simulate(t, decisions)
    const d = draft(decisions, 48, ...fills)
    assert.ok(validWalkDraft(t, JSON.parse(JSON.stringify(d))))
    assert.ok(inProgress({ walk: d, draft: { tags: [], confidence: 70 } }))
    const before = liveReading(t, index, d.live, summary)
    decisions.push(decisionFrom(d, summary))
    const after = simulate(t, decisions)
    near(before.change, after.change)
    assert.equal(before.holding, after.holding)
    if (before.holding) near(before.floating, after.steps.at(-1).floating)
  }
  const [row] = walkRows([{ total: 10, decisions, caseId: t.id }], new Map([[t.id, t]]))
  assert.deepEqual(row.summary.trades.map(t => [t.day, t.tick]), [[1, 1], [2, 1], [2, 2], [4, 0], [6, 0]])
  assert.ok(row.summary.holding)
})

test('reject invalid clocks, trading at a future or closing price, repeated clicks and same-day round trips', () => {
  const entry = day('buy', buy(0))
  for (const patch of [draft([], -1), draft([], 49), draft([], 1.5), draft([], 0, buy(1)),
    draft([], 48, buy(48)), draft([], 1, sell(1)), draft([], 10, buy(1), sell(2)), draft([entry], 3, sell(2), buy(2)),
    draft([entry], 4, sell(2), buy(3), sell(4)), draft([entry], 10, buy(0)), { ...draft([], 1), action: 'buy' }]) {
    assert.equal(validWalkDraft(t, patch), false)
  }
  for (const d of [day('watch', buy(2)), day('buy'), day('buy', buy(48)), { ...entry, size: 50 }]) {
    assert.throws(() => simulate(t, [d]))
  }
})
