import assert from 'node:assert/strict'
import test from 'node:test'
import bank from '../src/data/cases.json' with { type: 'json' }
import { N } from '../src/engine.ts'
import {
  actions, bearishResult, bearishWalk, decisionFrom, expectationStats, isExpectation, openingReference, openingReading, orderLabel, restoreFeedbackDraft,
  planLevels, planResponses, reading, simulate, startWalk, surprise, validWalkDraft, walkReview, walkRows,
} from '../src/walk.ts'

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`)
const order = (action, plan) => ({ action, note: '', ...plan })
const orders = (...actions) => actions.map((action) => order(action))
const bar = (open, close, volume = 100) =>
  ['', open, Math.max(open, close) + 1, Math.min(open, close) - 1, close, volume]
const locked = (price) => ['', price, price, price, price, 100]
function tape(...future) {
  const history = Array.from({ length: N }, () => bar(100, 100))
  // Different bases for the chart (first close), T close and actual entry.
  history[0] = bar(80, 80)
  return { id: 'case', bars: [...history, ...future] }
}

test('the available decisions follow the position and current floating result', () => {
  assert.deepEqual(actions(), ['watch', 'buy'])
  assert.deepEqual(actions(0), ['hold', 'sell'])
  assert.deepEqual(actions(-0.1), ['hold', 'stop', 'sell'])
  assert.deepEqual(actions(0.1), ['hold', 'take', 'sell'])
  const t = tape(bar(100, 98), bar(98, 99))
  const draft = startWalk()
  assert.equal(draft.total, 5)
  assert.equal(startWalk(10).total, 10)
  const empty = simulate(t, [])
  assert.equal(decisionFrom(draft, empty), undefined)
  assert.equal(decisionFrom({ ...draft, action: 'hold' }, empty), undefined)
  const decisions = orders('buy')
  const held = simulate(t, decisions)
  for (const action of ['watch', 'buy', 'take']) {
    assert.equal(decisionFrom({ ...draft, decisions, action }, held), undefined)
    assert.throws(() => simulate(t, [...decisions, order(action)]))
  }
  assert.throws(() => simulate(t, orders('sell')))
  assert.equal(decisionFrom({ ...draft, decisions: Array(5).fill(order('watch')), action: 'buy' }, empty), undefined)
})

test('only entries capture the optional plan and invalid thresholds cannot advance a day', () => {
  const draft = { ...startWalk(), action: 'buy', note: '  看量  ' }
  const empty = simulate(tape(), [])
  assert.deepEqual(decisionFrom(draft, empty), { action: 'buy', note: '看量' })
  const planned = { ...draft, stop: '2.50', take: '6' }
  assert.deepEqual(decisionFrom(planned, empty), { action: 'buy', note: '看量', stop: 2.5, take: 6 })
  assert.deepEqual(decisionFrom({ ...planned, action: 'watch' }, empty), { action: 'watch', note: '看量' })
  for (const bad of ['-1', '0', '0.00', '1.234', '1e2', 'NaN', '5%']) {
    assert.equal(decisionFrom({ ...draft, stop: bad }, empty), undefined)
    assert.equal(decisionFrom({ ...draft, take: bad }, empty), undefined)
  }
  assert.equal(decisionFrom({ ...draft, stop: '100' }, empty), undefined)
})

test('every deck walk sees only confirmed bars and later choices never change earlier results', () => {
  for (const t of bank) {
    const decisions = []
    let prior = []
    for (let day = 0; day <= 10; day++) {
      const bars = t.bars.slice(0, N + day)
      for (let i = N + day; i < t.bars.length; i++) {
        Object.defineProperty(bars, i, { get: () => assert.fail(`Read future bar ${i} on day ${day}`) })
      }
      const visible = { ...t, bars }
      const s = simulate(visible, decisions)
      assert.equal(s.steps.length, day)
      if (day) assert.deepEqual(s.steps.slice(0, -1), prior)
      prior = s.steps
      const current = reading(visible, day)
      const i = N + day - 1
      near(current.move, ((bars[i][4] - bars[i - 1][4]) * 100) / bars[i - 1][4])
      const sum = bars.slice(i - 5, i).reduce((n, b) => n + b[5], 0)
      near(current.volume, (bars[i][5] * 5) / sum)
      if (day < 10) decisions.push(order(s.holding ? (day % 3 ? 'hold' : 'sell') : 'buy'))
    }
  }
})

test('a decision at the close uses the next open, even when a gap reverses the intended exit result', () => {
  const t = tape(bar(110, 104.5), bar(112.2, 117))
  const decisions = [order('buy', { stop: 5 }), order('stop')]
  const s = simulate(t, decisions)
  assert.deepEqual(s.trades.map((trade) => trade.day), [1, 2])
  near(s.trades[0].price, 137.5)
  near(s.trades[1].price, 140.25)
  near(s.steps[0].floating, -5)
  assert.equal(s.steps[0].signal, 'stop')
  assert.equal(s.steps[1].floating, undefined)
  near(s.trades[1].change, 2)
  near(s.change, 2)
  near(s.market, (7 / 110) * 100)
  near(s.drawdown, -5)
  const review = walkReview({ summary: s, decisions })
  assert.match(review, /-5\.00%/)
  assert.match(review, /\+2\.00%/)
})

test('an intraday touch is not a signal and a closing signal does not force a sale', () => {
  const t = tape(['', 100, 110, 90, 101, 200], bar(101, 103), bar(102, 96), bar(96, 94))
  const decisions = [order('buy', { stop: 4, take: 3 }), ...orders('hold', 'hold', 'stop')]
  const s = simulate(t, decisions)
  assert.deepEqual(s.steps.map((step) => step.signal), [undefined, 'take', 'stop', undefined])
  assert.equal(s.trades.length, 2)
  assert.equal(s.trades[1].action, 'stop')
  near(s.change, -4)
  near(s.drawdown, ((96 - 103) / 103) * 100)
  assert.match(walkReview({ summary: s, decisions }), /继续持有/)
})

test('two full entries compound cash, reset the first plan and track peak-to-trough drawdown', () => {
  const t = tape(bar(100, 106), bar(110, 107), bar(100, 98), bar(95, 105), bar(101, 106))
  const decisions = [order('buy', { stop: 1, take: 5 }), ...orders('take', 'buy', 'sell', 'watch')]
  const s = simulate(t, decisions)
  assert.deepEqual(s.steps.map((step) => step.signal), ['take', undefined, undefined, undefined, undefined])
  near(s.trades[1].change, 10)
  near(s.trades[3].change, -5)
  near(s.steps[2].floating, -2)
  near(s.steps[2].change, 7.8)
  near(s.change, 4.5)
  near(s.drawdown, -5)
  assert.equal(s.holding, false)
  assert.equal(s.entry, undefined)
})

test('blocked entries and exits consume one day and keep the pre-order position', () => {
  const t = tape(locked(105), bar(104, 104, 0), bar(100, 96), locked(93), bar(92, 90))
  const decisions = [...orders('buy', 'buy'), order('buy', { stop: 4 }), ...orders('stop', 'stop')]
  const s = simulate(t, decisions)
  assert.deepEqual(s.steps.map((step) => step.blocked), [true, true, false, true, false])
  assert.deepEqual(s.trades.map((trade) => trade.day), [3, 5])
  assert.equal(s.steps[1].floating, undefined)
  near(s.steps[3].floating, -7)
  near(s.change, -8)
  assert.match(walkReview({ summary: s, decisions }), /未模拟成交/)
})

test('staying out carries no P&L and a final-day position is marked to close without inventing an exit', () => {
  const t = tape(bar(101, 102), bar(102, 101), bar(101, 99), bar(100, 101), bar(100, 105))
  const idle = Array(5).fill(order('watch'))
  const watched = simulate(t, idle)
  assert.deepEqual(watched.trades, [])
  assert.equal(watched.change, 0)
  assert.equal(watched.drawdown, 0)
  assert.match(walkReview({ summary: watched, decisions: idle }), /观望/)
  const decisions = [...idle.slice(1), order('buy', { take: 5 })]
  const s = simulate(t, decisions)
  assert.equal(s.holding, true)
  assert.equal(s.entry.day, 5)
  assert.equal(s.trades.length, 1)
  near(s.change, 5)
  assert.equal(s.steps[4].signal, 'take')
  assert.match(walkReview({ summary: s, decisions }), /最后一天/)
})

test('one-day bearish calls compare closes even when the opening gap reverses the intraday move', () => {
  for (const [open, close, verdict] of [[90, 95, '看空命中'], [110, 105, '看空未命中'], [95, 100, '看空 · 平盘']]) {
    const t = tape(bar(open, close))
    const draft = startWalk(1)
    assert.ok(validWalkDraft(t, draft))
    const call = bearishWalk(t, draft, simulate(t, []), false)
    assert.deepEqual(call, { bearishFrom: 0, decisions: orders('watch') })
    const entry = { caseId: t.id, total: 1, ...call }
    const [row, ordinary] = walkRows([entry, { ...entry, bearishFrom: undefined }], new Map([[t.id, t]]))
    assert.equal(bearishResult(row).verdict, verdict)
    near(bearishResult(row).change, close - 100)
    assert.equal(row.summary.change, 0)
    assert.equal(bearishResult(ordinary), undefined)
  }
})

test('a bearish call locks the remaining days only when flat and before the next open', () => {
  const t = tape(bar(100, 105), bar(106, 110), bar(115, 108), bar(108, 103), bar(103, 105))
  const draft = { ...startWalk(), decisions: orders('buy', 'sell'), note: '  量能不足  ' }
  const summary = simulate(t, draft.decisions)
  for (const patch of [{ observing: true }, { live: { tick: 0, fills: [] } }, { action: 'buy' }]) {
    assert.equal(bearishWalk(t, { ...draft, ...patch }, summary, false), undefined)
  }
  const call = bearishWalk(t, draft, summary, false)
  assert.equal(call.bearishFrom, 2)
  assert.equal(draft.decisions.length, 2)
  assert.deepEqual(call.decisions.map(d => d.note), ['', '', '量能不足', '', ''])
  const entry = { caseId: t.id, total: 5, ...call }
  const invalid = [-1, 0, 1, 2.5, 5, '2'].map(bearishFrom => ({ ...entry, bearishFrom }))
  const rows = walkRows([entry, ...invalid], new Map([[t.id, t]]))
  assert.equal(rows.length, 1)
  assert.equal(bearishResult(rows[0]).verdict, '看空命中')
  near(bearishResult(rows[0]).change, (105 / 110 - 1) * 100)
  near(rows[0].summary.change, 6)
  assert.deepEqual(rows[0].summary.trades, summary.trades)
})

test('history reconstructs valid walks in order, ignoring unavailable or impossible records', () => {
  const t = bank.find((item) => item.symbol === '399001' && item.bars[N - 1][0] === '2024-01-31')
  const valid = { caseId: t.id, total: 5, decisions: orders('watch', 'watch', 'watch', 'buy', 'sell') }
  const rows = walkRows([
    { ...valid, id: 'first' },
    { ...valid, caseId: 'unknown' },
    { ...valid, total: 10 },
    { ...valid, total: 3, decisions: orders('buy', 'hold', 'sell') },
    { ...valid, decisions: orders('buy', 'buy', 'hold', 'sell', 'watch') },
    { ...valid, id: 'second', total: 10, decisions: Array(10).fill(order('watch')) },
  ], new Map([[t.id, t]]))
  assert.deepEqual(rows.map((row) => row.id), ['first', 'second'])
  const s = rows[0].summary
  assert.deepEqual(s.trades.map((trade) => trade.day), [4, 5])
  near(s.change, ((t.bars[N + 4][1] - t.bars[N + 3][1]) / t.bars[N + 3][1]) * 100)
})

test('count each line once per entry, separating blocked exits, holds and the terminal close', () => {
  const t = tape(bar(100, 95), locked(94), bar(94, 105), bar(104, 106), bar(100, 96), bar(94, 98), bar(100, 105))
  const buy = order('buy', { stop: 3, take: 4 })
  const summary = simulate(t, [buy, ...orders('stop', 'hold', 'hold', 'sell'), buy, order('take')])
  assert.deepEqual(planResponses([{summary}]), {
    stop: { held: 0, filled: 0, blocked: 1 }, take: { held: 1, filled: 1, blocked: 0 },
  })
  const lastDay = simulate(t, [buy])
  assert.equal(planResponses([{summary: lastDay}]).stop.held, 0)
  const levels = planLevels(lastDay, [buy])
  near(levels.stop, 97 / 80 * 100)
  near(levels.take, 104 / 80 * 100)
})

test('a broken draft or missing history row cannot prevent restoration', () => {
  const t = tape(bar(100, 95))
  const draft = { ...startWalk(), decisions: orders('buy'), action: 'stop' }
  assert.equal(validWalkDraft(t, draft), true)
  assert.equal(validWalkDraft(t, { ...draft, total: 50 }), false)
  assert.equal(validWalkDraft(t, { ...draft, decisions: orders('sell') }), false)
  assert.equal(validWalkDraft(t, { ...draft, decisions: [null] }), false)
  assert.deepEqual(walkRows([null], new Map()), [])
})

test('a partial entry preserves cash, adds share-weight the cost, trims leave the original plan in force', () => {
  const t = tape(bar(100, 104), bar(125, 110), bar(120, 105), bar(110, 120), bar(130, 125))
  const d = [
    order('buy', { size: 50, stop: 5, take: 9 }), order('buy', { size: 50 }),
    order('take', { size: 50 }), order('buy'), order('sell'),
  ]
  const first = simulate(t, d.slice(0, 1))
  near(first.change, 2)
  near(first.steps[0].exposure, 100 * 0.52 / 1.02)
  assert.equal(first.canAdd, true)
  assert.deepEqual(actions(first.steps[0].floating, first.canAdd), ['hold', 'buy', 'take', 'sell'])
  const added = simulate(t, d.slice(0, 2))
  // Spent 0.5 at 100 and 0.25 at 125. Cash 0.25, units 0.007.
  const average = 0.75 / 0.007
  near(added.entry.price, average / 80 * 100)
  near(added.trades[0].price, 125)
  near(added.trades[1].price, 156.25)
  near(added.change, 2)
  near(planLevels(added, d).stop, average / 80 * 95)
  near(planLevels(added, d).take, average / 80 * 109)
  const reduced = simulate(t, d.slice(0, 3))
  assert.equal(reduced.entry.day, 1)
  near(reduced.entry.price, added.entry.price)
  near(reduced.steps[2].trade.change, (120 / average - 1) * 100)
  near(reduced.change, 3.75)
  assert.equal(reduced.holding, true)
  const full = simulate(t, d.slice(0, 4))
  assert.equal(full.canAdd, false)
  assert.equal(full.steps[3].exposure, 100)
  const final = simulate(t, d)
  near(final.change, ((0.0035 + 0.67 / 110) * 130 - 1) * 100)
  assert.equal(final.holding, false)
  assert.equal(final.steps[4].exposure, 0)
  assert.equal(orderLabel(d[1], true), '加仓 50%')
  assert.equal(orderLabel(d[2], true), '止盈 50%')
})

test('blocked adds do not simulate exits or reset first trigger counts, partial sales are sell decisions', () => {
  const t = tape(bar(100, 92), locked(95), bar(90, 89), locked(85), bar(84, 86))
  const d = [order('buy', { size: 25, stop: 4 }), order('buy'), order('buy', { size: 50 }),
    order('stop', { size: 50 }), order('stop', { size: 50 })]
  const summary = simulate(t, d)
  assert.deepEqual(summary.steps.map((s) => s.blocked), [false, true, false, true, false])
  assert.deepEqual(planResponses([{ summary }]).stop, { held: 1, blocked: 0, filled: 0 })
  assert.match(walkReview({ summary, decisions: d }), /选择了加仓，次日未模拟成交/)
  assert.equal(summary.holding, true)
  assert.equal(summary.entry.day, 1)
  const partial = simulate(t, [d[0], order('stop', { size: 25 })])
  assert.deepEqual(planResponses([{ summary: partial }]).stop, { held: 0, blocked: 0, filled: 1 })
  assert.match(walkReview({ summary: partial, decisions: d }), /减仓/)
  const observation = simulate(t, orders('watch', 'watch'))
  assert.equal(observation.steps[1].blocked, false)
  assert.equal(observation.steps[1].buyBlocked, true)
  near(observation.steps[1].gap, (95 / 92 - 1) * 100)
  near(observation.steps[0].intraday, -8)
  assert.equal(observation.change, 0)
})

test('invalid sizes cannot advance or corrupt history, old full exposure orders still match explicit 100%', () => {
  const t = tape(bar(100, 106), bar(98, 110))
  const empty = simulate(t, [])
  for (const size of [0, 1, 50.5, '50', NaN, 110]) {
    const draft = { ...startWalk(), action: 'buy', size }
    assert.equal(validWalkDraft(t, draft), false)
    assert.equal(decisionFrom(draft, empty), undefined)
    assert.throws(() => simulate(t, [order('buy', { size })]))
  }
  assert.throws(() => simulate(t, [order('watch', { size: 50 })]))
  assert.throws(() => simulate(t, [order('buy', { size: 50 }), order('buy', { stop: 3 })]))
  const legacy = orders('buy', 'sell')
  assert.deepEqual(simulate(t, legacy), simulate(t, legacy.map((d) => ({ ...d, size: 100 }))))
})

test('opening phase reads only the next open, never volume, extrema, close, fillability or a later bar', () => {
  const next = new Proxy(bar(108, 90), { get(target, key) {
    assert.equal(key, '1')
    return target[1]
  } })
  const t = tape(bar(99, 105), next)
  Object.defineProperty(t.bars, N + 2, { get: () => assert.fail('read a later bar') })
  const draft = { ...startWalk(), decisions: orders('buy'), observing: true, reference: 'high' }
  const summary = simulate(t, draft.decisions)
  const open = openingReading(t, draft.decisions.length)
  near(open.price, 135)
  near(open.gap, (108 / 105 - 1) * 100)
  const level = openingReference(t, 1, 'high')
  near(level.price, 132.5)
  near(level.distance, (108 / 106 - 1) * 100)
  assert.equal(validWalkDraft(t, draft), true)
  assert.equal(decisionFrom(draft, summary), undefined)
  assert.equal(decisionFrom({ ...draft, choice: 'wait' }, summary).action, 'hold')
})

test('an observation never trades the seen price and may alternate with real simulation orders', () => {
  const t = tape(bar(99, 105), bar(100, 94), bar(98, 112), bar(102, 93))
  const observe = { ...startWalk(), observing: true, choice: 'join', reference: 'low', reason: ' 量价配合 ' }
  const first = decisionFrom(observe, simulate(t, []))
  assert.deepEqual(first, order('watch', { feedback: { choice: 'join', reference: 'low', reason: '量价配合' } }))
  const buy = decisionFrom({ ...startWalk(), decisions: [first], action: 'buy', size: 25, stop: '5' }, simulate(t, [first]))
  const decisions = [first, buy]
  const draft = { ...observe, decisions, choice: 'pass' }
  assert.ok(validWalkDraft(t, JSON.parse(JSON.stringify(draft))))
  const held = decisionFrom(draft, simulate(t, decisions))
  assert.equal(held.action, 'hold')
  decisions.push(held, order('sell'))
  const summary = simulate(t, decisions)
  assert.deepEqual(summary.trades.map(s => s.day), [2, 4])
  near(summary.change, 0.5)
  assert.match(walkReview({ decisions, summary }), /查看了次日开盘/)
  assert.deepEqual(planResponses([{ decisions, summary }]).stop, { held: 0, blocked: 0, filled: 0 })
  assert.throws(() => simulate(t, [{ ...first, action: 'buy' }]))
  assert.throws(() => simulate(t, [{ ...first, feedback: { choice: 'join', reference: 'tomorrow' } }]))
  for (const patch of [{ action: 'buy' }, { choice: 'buy' }, { reference: 'open' }]) {
    const invalid = { ...observe, ...patch }
    assert.equal(validWalkDraft(t, invalid), false)
    assert.equal(decisionFrom(invalid, simulate(t, [])), undefined)
  }
})

test('only previously executed orders carry over when retiring a locked forecast', () => {
  const t = tape(bar(99, 105), bar(100, 94))
  const prior = order('buy', { size: 25, note: '试仓', forecast: { expected: 2, response: 'more', reason: '回踩' } })
  const draft = {
    ...startWalk(), decisions: [prior], action: 'sell', expected: '1', note: '关注前高',
    locked: { order: order('sell'), expected: 1 }, response: 'less', reason: '高开过多',
  }
  const migrated = restoreFeedbackDraft(draft)
  assert.ok(validWalkDraft(t, migrated))
  assert.equal(migrated.observing, true)
  assert.equal(migrated.note, draft.note)
  assert.equal(migrated.reason, draft.reason)
  assert.equal(migrated.locked, undefined)
  assert.equal(migrated.expected, undefined)
  assert.equal(migrated.action, undefined)
  assert.deepEqual(migrated.decisions, [order('buy', { size: 25, note: '试仓 · 回踩' })])
  const summary = simulate(t, migrated.decisions)
  assert.deepEqual(summary, simulate(t, [prior]))
  assert.equal(decisionFrom(migrated, summary), undefined)
  const observed = decisionFrom({ ...migrated, choice: 'pass' }, summary)
  assert.equal(simulate(t, [...migrated.decisions, observed]).trades.length, 1)
})

test('expectation summaries separate revisions from kept plans and exclude flat or undecided day moves', () => {
  const t = tape(bar(101, 110), bar(110, 100), bar(98, 100), bar(100, 100), bar(101, 102))
  const d = [
    order('buy', { forecast: { expected: 0.5, response: 'more' } }),
    order('sell', { forecast: { expected: 0.5, response: 'more' } }),
    order('watch', { forecast: { expected: -1, response: 'wait' } }),
    order('watch', { forecast: { expected: 0, response: 'less' } }),
    order('watch', { forecast: { expected: -2, response: 'more' } }),
  ]
  const entries = [{ caseId: t.id, total: 5, decisions: d }]
  const rows = walkRows(JSON.parse(JSON.stringify(entries)), new Map([[t.id, t]]))
  assert.equal(isExpectation(rows[0]), true)
  assert.equal(rows[0].summary.trades.length, 2)
  assert.deepEqual(expectationStats(rows), {
    count: 5, changed: 3, within: 3, absoluteError: 1,
    kept: { count: 1, matches: 1 }, revised: { count: 2, matches: 1 },
  })
  assert.equal(surprise(-1.51, -1).label, '弱于预期')
  assert.equal(surprise(1.51, 1).label, '强于预期')
  assert.equal(surprise(1.5, 1).label, '符合预期')
  const legacy = orders('watch')
  assert.equal(expectationStats([{ decisions: legacy, summary: simulate(t, legacy) }]), undefined)
  assert.equal(isExpectation({ decisions: legacy }), false)
})

test('legacy forecasts remain readable without allowing incomplete or mixed records', () => {
  const t = tape(bar(100, 100), bar(101, 102))
  const initial = { ...startWalk(), action: 'watch' }
  const locked = { order: order('watch'), expected: 0 }
  for (const patch of [
    { locked: { ...locked, expected: null } }, { locked: { ...locked, order: order('sell') } },
    { locked, response: 'unrecognized' }, { response: 'wait' }, { locked, reason: 1 },
  ]) assert.equal(validWalkDraft(t, { ...initial, ...patch }), false)
  const d = order('watch', { forecast: { expected: 0, response: 'wait' } })
  const mixed = { ...initial, locked, response: 'wait', decisions: orders('watch') }
  assert.equal(validWalkDraft(t, mixed), false)
  assert.equal(decisionFrom(mixed, simulate(t, mixed.decisions)), undefined)
  assert.equal(decisionFrom({ ...initial, decisions: [d] }, simulate(t, [d])), undefined)
  assert.throws(() => simulate(t, [d, order('watch')]))
  assert.throws(() => simulate(t, [order('watch'), d]))
  assert.throws(() => simulate(t, [order('watch', { forecast: { expected: 3 } })]))
})
