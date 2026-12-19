import assert from 'node:assert/strict'
import test from 'node:test'
import bank from '../src/data/cases.json' with { type: 'json' }
import { N } from '../src/engine.ts'
import { actions, decisionFrom, planLevels, planResponses, reading, simulate, startWalk, validWalkDraft, walkReview, walkRows } from '../src/walk.ts'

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
