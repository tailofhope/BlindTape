import assert from 'node:assert/strict'
import test from 'node:test'
import {
  anonymize,
  changeRange,
  dayId,
  draw,
  drawTraining,
  evaluate,
  groups,
  hasDraft,
  inDateRange,
  indicators,
  initial,
  judgmentDate,
  movingAverage,
  restorePreferences,
  score,
  stats,
  streak,
  validRange,
} from '../src/engine.ts'

function tape(id, kind = 'stock') {
  // Deliberately different opens and off-horizon closes catch shifted windows.
  const closes = { 59: 100, 60: 105, 62: 94, 64: 100, 69: 115 }
  const bars = Array.from({ length: 70 }, (_, i) => {
    const c = closes[i] ?? 80
    return ['2000-01-01', c - 1, c + 2, c - 2, c, i < 60 ? 20 : 200]
  })
  return { id, kind, bars }
}

const bank = [tape('A'), tape('B', 'index'), tape('C')]
const lookup = new Map(bank.map((t) => [t.id, t]))
const answer = (caseId, direction, horizon = 1) => ({ caseId, direction, horizon })
const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`)

test('all four horizons use the 60th close and the exact target close for either direction', () => {
  for (const [horizon, end, bull, bear] of [
    [1, 105, 'win', 'loss'],
    [3, 94, 'loss', 'win'],
    [5, 100, 'flat', 'flat'],
    [10, 115, 'win', 'loss'],
  ]) {
    for (const [direction, expected] of [
      ['up', bull],
      ['down', bear],
    ]) {
      const result = evaluate(bank[0], { horizon, direction })
      assert.equal(result.start, 100)
      assert.equal(result.end, end)
      assert.equal(result.outcome, expected)
      closeTo(result.change, end - 100)
    }
  }
})

test('scoring preserves attempts in order, skips missing cases and excludes ties from accuracy', () => {
  const rows = score(
    [
      answer('C', 'up'),
      answer('gone', 'up'),
      answer('B', 'down'),
      answer('A', 'down', 3),
      answer('C', 'up', 5),
    ],
    lookup,
  )
  assert.deepEqual(
    rows.map((e) => e.tape.id),
    ['C', 'B', 'A', 'C'],
  )
  assert.deepEqual(stats(rows), { wins: 2, count: 3, rate: 67, label: '67%' })
  assert.deepEqual(stats([rows[1]]), { wins: 0, count: 1, rate: 0, label: '0%' })
  assert.deepEqual(stats([rows[3]]), { wins: 0, count: 0, rate: null, label: '—' })
  assert.deepEqual(stats([]), stats([rows[3]]))
})

test('streak counts local calendar days once across midnight, with grace until the next day ends', () => {
  const days = ['2024-12-29', '2024-12-31', '2024-12-31', '2025-01-01'].map((day) => ({ day }))
  const midnight = new Date(2025, 0, 1, 0, 1)
  assert.equal(dayId(midnight), '2025-01-01')
  assert.equal(streak(days, midnight), 2)
  assert.equal(streak(days, new Date(2025, 0, 2, 23, 59)), 2)
  assert.equal(streak(days, new Date(2025, 0, 3)), 0)
  assert.equal(streak([], midnight), 0)
  const leap = ['2024-02-28', '2024-02-29', '2024-03-01'].map((day) => ({ day }))
  assert.equal(streak(leap, new Date(2024, 2, 1)), 3)
})

test('wrong answers are unique per case and only the latest attempt determines membership', () => {
  const entries = [answer('A', 'down'), answer('A', 'down'), answer('B', 'up', 5)]
  const pools = () => groups(bank, score(entries, lookup), ['B', 'C', 'C', 'gone'])
  assert.deepEqual(pools().wrong, [bank[0]])
  assert.deepEqual(pools().new, [bank[2]])
  assert.deepEqual(pools().index, [bank[1]])
  assert.deepEqual(pools().stock, [bank[0], bank[2]])
  assert.deepEqual(pools().stars, [bank[1], bank[2]])
  entries.unshift(answer('A', 'up'))
  assert.deepEqual(pools().wrong, [])
  entries.unshift(answer('A', 'down'))
  assert.deepEqual(pools().wrong, [bank[0]])
})

test('empty decks do not draw, singleton retries clear the old result and draft without mutating history', () => {
  const profile = initial('A')
  assert.equal(
    draw([], 'wrong', profile, () => assert.fail('empty pool used randomness')),
    undefined,
  )
  profile.entries.push(answer('A', 'down'))
  profile.training.resultId = 'old'
  profile.training.draft.note = 'old note'
  const next = draw([bank[0]], 'wrong', profile)
  assert.deepEqual(next, { ...initial('A').training, mode: 'wrong' })
  assert.equal(profile.training.draft.note, 'old note')
  assert.equal(profile.entries.length, 1)
})

test('mixed practice prioritizes unattempted cases, exhausts a round and avoids an immediate repeat', () => {
  const profile = initial('A')
  profile.entries.push(answer('B', 'down'))
  const advance = () => {
    profile.training = draw(bank, 'all', profile, () => 0)
    return profile.training.id
  }
  assert.equal(advance(), 'C')
  assert.equal(advance(), 'B')
  assert.deepEqual(profile.training.seen, ['A', 'C', 'B'])
  assert.equal(advance(), 'A')
  assert.deepEqual(profile.training.seen, ['A'])
})

test('anonymization removes dates and anchors price and volume without reading ahead for the scale', () => {
  const { bars } = tape('example')
  const masked = anonymize(bars)
  assert.deepEqual(masked.slice(0, 60), anonymize(bars.slice(0, 60)))
  assert.ok(masked.every((b) => b[0] === ''))
  assert.equal(masked[0][4], 100)
  assert.equal(masked[59][4], 125)
  assert.equal(masked[59][5], 1)
  assert.equal(masked[60][5], 10)
  assert.equal(bars[0][4], 80)
})

test('moving averages wait for the full window and use pre-window closes for the first MA60', () => {
  assert.deepEqual(movingAverage([1, 2, 3, 7, 8], 3), [null, null, 2, 4, 6])
  const prices = [...Array(59).fill(10), 70, 130]
  assert.deepEqual(movingAverage(prices, 60).slice(-3), [null, 11, 13])
})

test('RSI seeds on 14 changes then uses Wilder smoothing, including one-sided moves', () => {
  const alternating = Array.from({ length: 15 }, (_, i) => 100 + (i % 2))
  const { rsi } = indicators([...alternating, 101])
  assert.deepEqual(rsi.slice(0, 14), Array(14).fill(null))
  closeTo(rsi[14], 50)
  closeTo(rsi[15], (100 * 15) / 28)
  const trend = Array.from({ length: 15 }, (_, i) => 100 + i)
  assert.equal(indicators(trend).rsi[14], 100)
  assert.equal(indicators(trend.reverse()).rsi[14], 0)
})

test('MACD uses 12/26/9 exponential averages and a doubled histogram without future influence', () => {
  const prefix = indicators([100, 101])
  const full = indicators([100, 101, 150, 80])
  const dif = 2 / 13 - 2 / 27
  closeTo(prefix.dif[1], dif)
  closeTo(prefix.dea[1], dif / 5)
  closeTo(prefix.macd[1], 2 * (dif - dif / 5))
  for (const key of ['dif', 'dea', 'macd']) assert.deepEqual(full[key].slice(0, 2), prefix[key])
})

test('resolving one horizon never clears an outstanding mistake at another horizon', () => {
  const entries = [answer('A', 'up', 1), answer('A', 'down', 1), answer('A', 'up', 3)]
  const wrong = () => groups(bank, score(entries, lookup), []).wrong
  assert.deepEqual(wrong(), [bank[0]])
  entries.unshift(answer('A', 'down', 3))
  assert.deepEqual(wrong(), [])
})

function datedTape(id, day, board = 'main') {
  const t = tape(id, board === 'index' ? 'index' : 'stock')
  t.board = board
  // A display window or a future validation day may straddle the filter boundaries.
  t.bars[59][0] = day
  t.bars[60][0] = '2027-01-04'
  return t
}
const period = { start: '2026-01-01', end: '2026-12-31' }
const deck = [
  datedTape('old', '2025-12-30'),
  datedTape('first', period.start),
  datedTape('last', period.end, 'index'),
  datedTape('later', '2027-01-04', 'star'),
]
const byId = new Map(deck.map((t) => [t.id, t]))

test('range uses T only, includes both endpoints and supports open and single-day ranges', () => {
  assert.equal(judgmentDate(deck[2]), period.end)
  assert.deepEqual(deck.filter((t) => inDateRange(t, period)), deck.slice(1, 3))
  const start = period.end
  assert.deepEqual(deck.filter((t) => inDateRange(t, { start, end: '' })), deck.slice(2))
  assert.deepEqual(deck.filter((t) => inDateRange(t, { start: '', end: start })), deck.slice(0, 3))
  assert.deepEqual(deck.filter((t) => inDateRange(t, { start, end: start })), [deck[2]])
  assert.equal(validRange({ start, end: period.start }), false)
  assert.equal(validRange({ start: '2026-02-29', end: '' }), false)
  assert.equal(validRange({ start: '2024-02-29', end: '' }), true)
})

test('all training queues and empty mode fallback stay in range without filtering the history', () => {
  const profile = initial('old')
  profile.entries = [answer('old', 'down'), answer('first', 'up', 3)]
  profile.stars = ['old', 'last']
  const scores = score(profile.entries, byId)
  const pools = groups(deck, scores, profile.stars, period)
  assert.deepEqual(Object.fromEntries(Object.entries(pools).map(([k, v]) => [k, v.map((t) => t.id)])), {
    all: ['first', 'last'], main: ['first'], chinext: [], star: [], bse: [],
    stock: ['first'], index: ['last'], new: ['last'], wrong: ['first'], stars: ['last'],
  })
  const wrong = drawTraining(pools, 'wrong', profile, scores)
  assert.equal(wrong.id, 'first')
  assert.equal(wrong.retryPeriod, 3)
  const fallback = drawTraining(pools, 'star', profile, scores)
  assert.equal(fallback.mode, 'all')
  assert.equal(fallback.id, 'last')
  assert.equal(stats(scores).count, 2)
  assert.equal(drawTraining(groups([], scores, []), 'all', profile, scores), undefined)
})

test('range change redraws an unanswered tape but keeps a draft or revealed result until the next draw', () => {
  const profile = initial('old')
  profile.training.mode = 'star'
  const next = changeRange(profile, period, deck, [])
  assert.deepEqual(next.prefs.dateRange, period)
  assert.ok(inDateRange(byId.get(next.training.id), period))
  assert.equal(next.training.mode, 'all')
  assert.equal(profile.training.id, 'old')
  for (const edit of [{ note: '草稿' }, { direction: 'down' }, { tags: ['均线趋势'] }, { confidence: 75 }]) {
    const draft = { ...profile.training.draft, ...edit }
    assert.ok(hasDraft(draft))
    const current = { ...profile, training: { ...profile.training, draft } }
    const changed = changeRange(current, period, deck, [])
    assert.deepEqual(changed.training, current.training)
    assert.deepEqual(changed.prefs.dateRange, period)
  }
  profile.training.resultId = 'revealed'
  const reviewed = changeRange(profile, period, deck, [])
  assert.deepEqual(reviewed.training, profile.training)
  const pools = groups(deck, [], [], reviewed.prefs.dateRange)
  assert.ok(inDateRange(byId.get(drawTraining(pools, reviewed.training.mode, reviewed, []).id), period))
})

test('old profiles keep all dates and missing or invalid ranges cannot strand a saved profile', () => {
  const p = initial('old')
  assert.deepEqual(restorePreferences(p.prefs, deck), p.prefs)
  const saved = { ...p.prefs, dateRange: period }
  assert.deepEqual(restorePreferences(saved, deck), saved)
  assert.deepEqual(restorePreferences(saved, [deck[0]]), p.prefs)
  assert.deepEqual(restorePreferences({ ...p.prefs, dateRange: { end: 'invalid' } }, deck), p.prefs)
  assert.equal(changeRange(p, period, [deck[0]], []), p)
  assert.equal(changeRange({ ...p, prefs: saved }, undefined, deck, []).prefs.dateRange, undefined)
})
