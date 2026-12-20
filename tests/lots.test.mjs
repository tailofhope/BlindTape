import { test } from 'node:test'
import assert from 'node:assert/strict'
import bank from '../src/data/cases.json' with { type: 'json' }
import replays from '../src/data/replays.json' with { type: 'json' }
import { hasFullReplay } from '../src/drills.ts'
import { N } from '../src/engine.ts'
import { growthSample } from '../src/growthData.ts'
import { decisionFrom, liveReading, simulate, skipDay, startWalk, validWalkDraft, walkRows } from '../src/walk.ts'

// Quotes below were checked against the original, unadjusted five-minute bars.
// Keep the expectations independent of the app's adjusted-price conversion.
const fixture = (symbol, start) => [...bank, ...replays].find(t => t.symbol === symbol && t.bars[N][0] === start)
const tape = fixture('688017', '2026-10-27')
const adjusted = fixture('601899', '2026-08-20')
const buy = (tick, lots) => ({ tick, action: 'buy', lots })
const sell = (tick, lots) => ({ tick, action: 'sell', lots })
const day = (...fills) => ({ action: fills[0]?.action ?? 'watch', fills, note: '' })
const hold = { action: 'hold', fills: [], note: '' }
const saved = value => JSON.parse(JSON.stringify(value))
const live = (t, decisions, tick, ...fills) =>
  liveReading(t, decisions.length, { tick, fills }, simulate(t, decisions))

function near(actual, expected, message = '') {
  assert.ok(Math.abs(actual - expected) < 1e-6, message + ' expected ' + expected + ', got ' + actual)
}

function account(result, expected) {
  const a = result.account
  assert.ok(a, 'missing lot account')
  for (const [key, value] of Object.entries(expected)) near(a[key], value, key)
  near(a.profit, a.realized + a.unrealized, 'profit decomposition')
  near(a.profit, a.cash + a.lots * 100 * a.price - 1_000_000, 'marked account value')
  near(result.change, a.profit / 1_000_000 * 100, 'percentage of initial cash')
}

test('integer lots use only revealed raw prices, debit 100 shares per lot and carry their weighted cost', () => {
  const [date, open] = tape.bars[N]
  const visible = { ...tape, bars: [...tape.bars.slice(0, N), new Proxy([date, open], {
    get(row, key) {
      assert.ok(key === '0' || key === '1', 'current daily answer was read')
      return row[key]
    },
  })] }
  account(live(visible, [], 0, buy(0, 2)), {
    lots: 2, sellable: 0, average: 281.08, price: 281.08, cash: 943784,
    realized: 0, unrealized: 0, profit: 0, adjustment: 0,
  })
  const opening = day(buy(0, 2), buy(1, 2))
  account(live(visible, [], 1, ...opening.fills), {
    lots: 4, sellable: 0, average: 283.465, price: 285.85, cash: 886614, profit: 954,
  })
  account(simulate(tape, [opening]), {
    lots: 4, average: 283.465, price: 275.33, cash: 886614, realized: 0, unrealized: -3254, profit: -3254,
  })
})

test('adding first does not lock yesterday’s lots or release today’s buys', () => {
  const prior = [day(buy(0, 2), buy(1, 2))]
  const add = buy(0, 2)
  account(live(tape, prior, 0, add), {
    lots: 6, sellable: 4, average: 280.31, price: 274, cash: 831814, profit: -3786,
  })
  account(live(tape, prior, 1, add, sell(1, 1)), {
    lots: 5, sellable: 3, average: 280.31, cash: 860048, price: 282.34,
    realized: 203, unrealized: 1015, profit: 1218,
  })
  assert.throws(() => live(tape, prior, 2, add, sell(1, 1), sell(2, 4)))
  const second = day(add, sell(1, 1), sell(2, 3))
  account(live(tape, prior, 2, ...second.fills), {
    lots: 2, sellable: 0, average: 280.31, cash: 944930, price: 282.94,
    realized: 992, unrealized: 526, profit: 1518,
  })
  const settled = simulate(tape, [...prior, second])
  assert.equal(settled.trades.length, 5)
  account(settled, { lots: 2, price: 291.98, realized: 992, unrealized: 2334, profit: 3326 })
  account(live(tape, [...prior, second], 0, sell(0, 2)), {
    lots: 0, sellable: 0, cash: 1002030, realized: 2030, unrealized: 0, profit: 2030,
  })
})

test('overnight basis adjustment credits cash once and reduces cost without using today’s close', () => {
  // Prior raw close 34.25, adjusted onto the second day’s scale 33.83.
  // Three lots receive (3425 - 3383) * 3 = 126 yuan before any new order.
  const prior = [day(buy(0, 3))]
  account(simulate(adjusted, prior), { average: 34, price: 34.25, profit: 75, adjustment: 0 })
  const [date, open] = adjusted.bars[N + 1]
  const visible = { ...adjusted, bars: [...adjusted.bars.slice(0, N + 1), [date, open]] }
  account(live(visible, prior, 0), {
    lots: 3, sellable: 3, price: 34.25, average: 33.58, cash: 989926,
    adjustment: 126, realized: 0, unrealized: 201, profit: 201,
  })
  account(live(visible, prior, 0, sell(0, 1)), {
    lots: 2, sellable: 2, average: 33.58, cash: 993351, adjustment: 126,
    realized: 67, unrealized: 134, profit: 201,
  })
  const carried = simulate(adjusted, [...prior, hold])
  account(carried, { adjustment: 126, average: 33.58, price: 34.74, cash: 989926, profit: 348 })
  account(simulate(adjusted, [...prior, hold, day(sell(0, 3))]), {
    lots: 0, adjustment: 126, cash: 1000546, realized: 546, unrealized: 0, profit: 546,
  })
  account(simulate(adjusted, [day(), day(buy(0, 3))]), { adjustment: 0, average: 34.25, profit: 147 })
})

test('bad quantities, overspending, duplicate ticks, future fills and same-day selling are rejected', () => {
  const invalid = [0, -1, .5, '1', null, true, NaN, Infinity, Number.MAX_SAFE_INTEGER, 36].map(n => [buy(0, n)])
  invalid.push([buy(0, 35), buy(1, 1)], [buy(0, 1), buy(0, 1)], [buy(0, 1), sell(1, 1)],
    [sell(0, 1)], [buy(-1, 1)], [buy(48, 1)], [buy(1, 1), buy(0, 1)])
  for (const fills of invalid) {
    assert.throws(() => simulate(tape, [day(...fills)]))
    assert.throws(() => live(tape, [], 48, ...fills))
  }
  assert.throws(() => live(tape, [], 2, buy(3, 1)))
  assert.throws(() => live(tape, [day(buy(0, 2))], 3, sell(1, 2), buy(2, 3), sell(3, 1)))
  account(live(tape, [], 0, buy(0, 35)), { cash: 16220, lots: 35, sellable: 0 })
})

test('saved drafts, skipped days and history replay preserve individual fills and do not re-credit adjustments', () => {
  const prior = [day(buy(0, 3))]
  const fills = [sell(0, 2), buy(1, 1)]
  const draft = saved({ ...startWalk(5), decisions: prior, live: { tick: 1, fills }, note: '分批退出' })
  assert.equal(validWalkDraft(adjusted, draft), true)
  const summary = simulate(adjusted, prior)
  assert.equal(decisionFrom(draft, summary), undefined)
  const second = decisionFrom({ ...draft, live: { tick: 48, fills } }, summary)
  assert.deepEqual(second.fills, fills)
  assert.equal(second.note, draft.note)
  account(live(adjusted, prior, 1, ...fills), { sellable: 1, lots: 2, adjustment: 126, average: 33.83 })
  const firstTwo = [...prior, second]
  const skipped = skipDay({ ...startWalk(), decisions: firstTwo }, simulate(adjusted, firstTwo))
  assert.deepEqual(skipped, hold)
  const decisions = [...firstTwo, skipped, day(sell(0, 2)), day()]
  const before = simulate(adjusted, decisions)
  const bank = new Map([[adjusted.id, adjusted]])
  const persisted = saved({ caseId: adjusted.id, total: 5, decisions })
  const [restored] = walkRows([persisted], bank)
  assert.deepEqual(restored.summary.account, before.account)
  assert.deepEqual(restored.summary.trades, before.trades)
  account(restored.summary, { adjustment: 126, realized: 308, profit: 308, cash: 1000308 })
  persisted.decisions[1].fills[0].lots = 4
  assert.deepEqual(walkRows([persisted], bank), [])
  assert.equal(validWalkDraft(adjusted, { ...draft, live: { tick: 0, fills: [sell(0, 4)] } }), false)
})

test('legacy percentage rounds still replay, but a round cannot switch units even after closing a position', () => {
  const legacyBuy = { action: 'buy', tick: 0 }
  const legacySell = { action: 'sell', tick: 0 }
  const old = [day(legacyBuy), day(legacySell), day(), day(), day()]
  const [row] = walkRows([saved({ total: 5, decisions: old, caseId: tape.id })], new Map([[tape.id, tape]]))
  near(row.summary.change, (tape.bars[N + 1][1] / tape.bars[N][1] - 1) * 100)
  assert.throws(() => simulate(tape, [day(legacyBuy), day(sell(0, 1))]))
  assert.throws(() => simulate(tape, [day(buy(0, 1)), day(legacySell)]))
  assert.throws(() => simulate(tape, [day(legacyBuy), day(legacySell), day(buy(0, 1))]))
  assert.throws(() => simulate(tape, [day(buy(0, 1)), day(sell(0, 1)), day(legacyBuy)]))
  assert.throws(() => live(tape, [], 1, buy(0, 1), { ...legacyBuy, tick: 1 }))
})

test('a ten-day hold settles at the live mark throughout every complete replay, including basis changes', () => {
  const pool = [...bank, ...replays].filter(hasFullReplay)
  let changes = 0
  for (const t of pool) {
    const decisions = []
    let summary = simulate(t, decisions)
    for (let i = 0; i < 10; i++) {
      const decision = i ? hold : day(buy(0, 1))
      const quote = liveReading(t, i, { tick: 48, fills: decision.fills }, summary)
      decisions.push(decision)
      summary = simulate(t, decisions)
      assert.deepEqual(summary.account, quote.account, t.id + ' day ' + (i + 1))
      account(summary, { lots: 1, realized: 0, sellable: i ? 1 : 0 })
    }
    if (summary.account.adjustment) changes++
  }
  assert.equal(changes, 32)
})

test('growth counts every sell, including sales that follow an intraday add', () => {
  const decisions = [day(buy(0, 3)), day(buy(1, 2), sell(2, 1), sell(3, 2)), day(sell(0, 2))]
  const today = '2026-10-29'
  const rows = [{ decisions, summary: simulate(tape, decisions), day: today, created: 1 }]
  const { summary } = growthSample({ mode: 'walk', rows }, false, { kind: 'week' }, today)
  assert.equal(summary.current.主动卖出, 3)
  assert.equal(summary.current.题数, 1)
  assert.equal(summary.current.期末持仓, 0)
})
