import assert from 'node:assert/strict'
import test from 'node:test'
import {
  byGroup, compareModes, comparePool, strengthRows, compareThemes, comparisons, drawComparison, hasSelection,
  isHit, lockChoice, isLegacy, validComparison, validSession,
} from '../src/compare.ts'
import { backdrop, comparisonData, marketDates, openingBackdrop } from '../src/context.ts'
import { drawDrill, drillPools, drills, setups, similarCase, unseenCases } from '../src/drills.ts'
import { groups, initial, judgmentDate } from '../src/engine.ts'
import { capitalAt } from '../src/capital.ts'
import bank from '../src/data/cases.json' with { type: 'json' }
import market from '../src/data/market.json' with { type: 'json' }
import amounts from '../src/data/marketAmount.json' with { type: 'json' }
import minutes from '../src/data/intraday.json' with { type: 'json' }

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' vs ' + b)
const dayOf = (g) => judgmentDate(g.tapes[0])
const sameDay = (day) => ({ start: day, end: day })
const idMap = (rows) => new Map(rows.map(t => [t.id, t]))
// Later session dates may be used for coverage or deduplication, never their prices or volumes.
function blind(tape) {
  return { ...tape, bars: tape.bars.map((b, i) => i < 60 ? b : new Proxy(b, {
    get(bar, key) {
      assert.equal(key, '0', 'read future bar ' + i + ' field ' + String(key))
      return bar[0]
    },
  })) }
}

test('every trio restores the same 60 + 3 trading sessions and avoids reused symbol windows', () => {
  const occupied = new Set()
  assert.equal(comparisons.length, byGroup.size)
  assert.deepEqual(marketDates, Object.keys(market).sort())
  assert.deepEqual(new Set(comparisons.map(g => g.theme)), new Set(compareThemes))
  for (const [i, group] of comparisons.entries()) {
    const [day, theme, raw] = comparisonData.groups[i]
    assert.equal(dayOf(group), day)
    assert.equal(group.theme, theme)
    assert.equal(byGroup.get(group.id), group)
    assert.equal(group.tapes.length, 3)
    const end = marketDates.indexOf(day)
    const dates = marketDates.slice(end - 59, end + 4)
    for (const [j, tape] of group.tapes.entries()) {
      assert.equal(tape.symbol, raw[j][0])
      assert.equal(tape.board, comparisonData.boards[comparisonData.symbols.indexOf(tape.symbol)])
      assert.deepEqual(tape.bars.map(b => b[0]), dates)
      assert.deepEqual(tape.bars[59].slice(1), raw[j][3][59])
      for (const date of dates) {
        const key = tape.symbol + '/' + date
        assert.ok(!occupied.has(key), key)
        occupied.add(key)
      }
    }
    const values = group.tapes.map(t => theme === '同行对照' ? backdrop(t, 59).group : t.board)
    assert.ok(values[0] && new Set(values).size === 1)
  }
})

test('intraday trios require all three sessions on the next trading day, filtered by the judgment date', () => {
  const mode = '分时对照'
  assert.ok(compareModes.includes(mode))
  const covered = comparisons.filter(g => g.tapes.every(t => {
    const session = minutes[t.symbol]?.[t.bars[60][0]]
    return session?.[0].length === 48 && session[1].length === 48
  }))
  assert.ok(covered.length > 0)
  assert.deepEqual(comparePool(mode).map(g => g.id), covered.map(g => g.id))
  const [g] = covered
  const range = sameDay(dayOf(g))
  const s = drawComparison(mode, range, [])
  assert.equal(s.draft.groupId, g.id)
  assert.ok(validSession(s, []))
  const unavailable = comparisons.find(t => !covered.includes(t))
  assert.equal(drawComparison(mode, sameDay(dayOf(unavailable)), []), undefined)
})

test('comparison draws use T inclusively, prefer fresh trios, clear the choice and discard legacy settings', () => {
  const mode = '放量突破'
  const [a, b, c] = comparePool(mode)
  const range = { start: dayOf(a), end: dayOf(c) }
  assert.deepEqual(comparePool(mode, range), [a, b, c])
  assert.deepEqual(comparePool('综合对照', sameDay(dayOf(b))), [b])
  assert.equal(drawComparison('同行对照', sameDay(dayOf(a)), []), undefined)
  const previous = { mode, draft: { groupId: a.id, line: 'high', pick: 0, reason: '量价配合' }, seen: [a.id] }
  const next = drawComparison(mode, range, [{ groupId: b.id }], previous, () => 0)
  assert.deepEqual(next.draft, { groupId: c.id, reason: '' })
  assert.deepEqual(next.seen, [a.id, c.id])
  assert.equal(drawComparison(mode, range, [], next, () => 0).draft.groupId, b.id)
  assert.deepEqual(previous.seen, [a.id])
  assert.equal(drawComparison(mode, sameDay(dayOf(a)), [], previous).draft.groupId, a.id)
})

test('locking treats A and abstaining as deliberate choices, and restored results must match the group', () => {
  const s = drawComparison('放量突破', undefined, [], undefined, () => 0)
  const d = s.draft
  assert.ok(validSession(s, []))
  assert.ok(!hasSelection(s))
  assert.equal(lockChoice({ ...d, reason: '未选择' }), undefined)
  for (const reason of ['', '   ', '量'.repeat(161)]) assert.equal(lockChoice({ ...d, pick: 0, reason }), undefined)
  for (const pick of [-1, 1.5, 4, '0']) assert.equal(lockChoice({ ...d, pick, reason: '量价' }), undefined)
  const first = lockChoice({ ...d, pick: 0, reason: '  量价配合  ' })
  const second = lockChoice({ ...d, pick: 3, reason: '放弃' })
  assert.deepEqual(first, { pick: 0, reason: '量价配合' })
  assert.deepEqual(second, { pick: 3, reason: '放弃' })
  const half = { ...s, draft: { ...d, first } }
  assert.ok(hasSelection(half) && validSession(half, []))
  const entry = { groupId: d.groupId, line: 'close', first, second, id: 'result', created: 1, day: dayOf(byGroup.get(d.groupId)) }
  const finished = { ...half, resultId: entry.id }
  assert.ok(validComparison(entry) && validSession(finished, [entry]))
  assert.ok(isLegacy(entry))
  const fresh = { ...entry, line: undefined }
  assert.ok(validComparison(fresh) && !isLegacy(fresh))
  assert.ok(!validSession(finished, []) && !validSession(finished, [{ ...entry, groupId: 'other' }]))
  for (const patch of [{ first: null }, { second: { pick: 0, reason: '' } }, { line: 'low' }, { groupId: 'missing' }]) {
    assert.ok(!validComparison({ ...entry, ...patch }))
  }
  assert.ok(!validSession({ ...half, draft: { ...d, pick: 10 } }, []))
})

function fixture() {
  return {
    kind: 'stock', board: 'main', theme: '放量突破',
    bars: marketDates.slice(0, 70).map(day => [day, 100, 101, 99, 100, 100]),
  }
}

test('a weak first day can still win by day 3, including the Jan 19 comparison', () => {
  const group = comparisons.find(g => dayOf(g) === '2023-01-19' && g.theme === '放量突破')
  const rows = strengthRows(group)
  assert.deepEqual(rows.map(r => r.cumulative[2]), [-1.49, -3.28, 5.10])
  assert.deepEqual(rows[2].cumulative, [-1.89, 7.93, 5.10])
  assert.deepEqual(rows.map(r => r.rank), [2, 3, 1])
  assert.deepEqual([0,1,2,3].map(p => isHit(rows,p)), [false,false,true,false])
})

test('all three days use T close, positive ties share first, only abstention wins without gains', () => {
  const tapes = [fixture(), fixture(), fixture()]
  tapes[0].bars[60].splice(1,4,120,125,80,90)
  for (const [i, end] of [110,110.001,100].entries()) tapes[i].bars[62][4] = end
  const rows = strengthRows({ tapes })
  assert.deepEqual(rows[0].cumulative, [-10,0,10])
  near(rows[0].gap, 20)
  near(rows[0].change, -10)
  near(rows[0].move, -25)
  assert.deepEqual(rows.map(r => r.rank), [1,1,3])
  assert.deepEqual([0,1,2,3].map(p => isHit(rows,p)), [true,true,false,false])
  for (const [i, end] of [99,97,100].entries()) tapes[i].bars[62][4] = end
  const losses = strengthRows({ tapes })
  assert.deepEqual(losses.map(r => r.rank), [2,3,1])
  assert.deepEqual([0,1,2,3].map(p => isHit(losses,p)), [false,false,false,true])
})

test('market context uses the selected close, previous five sessions, dated capitalization and available peers', () => {
  const tape = comparePool('同行对照')[0].tapes[0]
  const day = judgmentDate(tape)
  const m = backdrop(blind(tape), 59)
  const sum = (date) => amounts[date][0] + amounts[date][1]
  assert.equal(m.amount, sum(day))
  assert.equal(m.previousAmount, sum(tape.bars[58][0]))
  near(m.ratio, m.amount * 5 / tape.bars.slice(54, 59).reduce((a, b) => a + sum(b[0]), 0))
  near(m.sh, 100 * (market[day][1] / market[tape.bars[58][0]][1] - 1))
  near(m.sz, 100 * (market[day][2] / market[tape.bars[58][0]][2] - 1))
  assert.ok(m.capital?.total >= m.capital?.float && m.capital.float > 0)
  assert.deepEqual(m.capital, capitalAt(tape.symbol, day))
  const moves = comparisonData.moves[day]
  assert.equal(m.count, moves.filter(n => n != null).length)
  assert.equal(m.up, moves.filter(n => n > 0).length)
  assert.equal(m.down, moves.filter(n => n < 0).length)
  const board = moves.filter((v, i) => v != null && comparisonData.boards[i] === tape.board)
  const own = moves[comparisonData.symbols.indexOf(tape.symbol)]
  assert.equal(m.board.count, board.length)
  assert.equal(m.board.up, board.filter(v => v > 0).length)
  assert.equal(m.board.rank, board.filter(v => v > own).length + 1)
  assert.ok(m.peers.some(p => p.symbol === tape.symbol))
  for (const [i, p] of m.peers.entries()) {
    assert.ok(comparisonData.peers[m.group].includes(p.symbol))
    assert.equal(p.change, moves[comparisonData.symbols.indexOf(p.symbol)] / 100)
    if (i) assert.ok(p.change <= m.peers[i - 1].change)
  }
  const index = backdrop({ ...tape, kind: 'index' }, 59)
  assert.equal(index.capital, undefined)
  assert.equal(index.board, undefined)
  assert.deepEqual(index.peers, [])
  const unknown = backdrop({ ...tape, symbol: '000000' }, 59)
  assert.equal(unknown.board.rank, undefined)
  assert.equal(unknown.capital, undefined)
  assert.equal(backdrop(tape, -1), undefined)
  const [sh, sz] = comparisonData.openings[tape.bars[60][0]]
  const open = openingBackdrop(blind(tape), 60)
  near(open.sh, 100 * (sh / market[day][1] - 1))
  near(open.sz, 100 * (sz / market[day][2] - 1))
})

test('event drills use only observable setups and distinguish a first board from another recent limit', () => {
  const t = fixture()
  t.bars[59].splice(1, 5, 101, 110, 100, 110, 180)
  assert.ok(setups(blind(t)).includes('first'))
  t.bars[54].splice(1, 5, 102, 110, 100, 110, 125)
  assert.ok(!setups(blind(t)).includes('first'))
  assert.deepEqual(setups({ ...t, kind: 'index' }), [])
  t.bars[53][4] = 90
  t.bars[59][4] = 99
  assert.ok(setups(blind(t)).includes('divergence'))
  t.bars[48][4] = 85
  t.bars[56][3] = 80
  t.bars[57][4] = 105
  t.bars[59][4] = 110
  const events = setups(blind(t))
  for (const id of ['turn', 'accelerate', 'second']) assert.ok(events.includes(id), id)
})

test('specialists honor prefiltered dates, exclude indices and use actual T+1 minute and auction coverage', () => {
  const pools = drillPools(bank.map(blind))
  for (const [id, label] of Object.entries(drills)) {
    assert.ok(pools[id].length && pools[id].every(t => t.kind === 'stock'), label)
  }
  const covered = bank.filter(t => t.kind === 'stock' && minutes[t.symbol]?.[t.bars[60][0]])
  const ids = (rows) => rows.map(t => t.id)
  assert.deepEqual(ids(pools.minute), ids(covered))
  assert.deepEqual(ids(pools.auction), ids(covered.filter(t => minutes[t.symbol][t.bars[60][0]][2] != null)))
  const t = pools.first[0]
  const one = groups(bank, [], [], sameDay(judgmentDate(t)))
  assert.equal(drawDrill(drillPools(one.all).first, 'first', initial(t.id)).id, t.id)
  assert.equal(drawDrill([], 'first', initial(t.id)), undefined)
  const [a, b, c] = pools.first
  const p = initial(a.id)
  p.training = { ...p.training, mode: 'stock', drill: 'first', seen: [a.id, b.id] }
  const next = drawDrill([a, b, c], 'first', p)
  assert.equal(next.id, c.id)
  assert.equal(next.drill, 'first')
})

test('similar drills skip all revealed modes, overlapping comparison windows and unseen but unrelated shapes', () => {
  const g = comparisons[0]
  const sample = g.tapes[0]
  const make = (id, extra = {}) => blind({ ...sample, id, symbol: id, ...extra })
  const source = make('source')
  const exact = make('unseen')
  const different = make('further')
  different.bars = different.bars.map((b, i) => i === 59 ? [...b.slice(0, 5), b[5] * 5] : b)
  const overlap = make('overlap', { symbol: sample.symbol })
  const others = [make('predict'), make('walk'), make('partial'), make('index', { kind: 'index' }), make('other', { theme: 'other' })]
  const all = [source, ...others, overlap, different, exact]
  const lookup = idMap(all)
  const p = { ...initial(source.id), entries: [{ caseId: 'predict' }], walks: [{ caseId: 'walk' }], revealed: ['partial'] }
  for (const extra of [
    { comparisons: [{ groupId: g.id }] },
    { compare: { draft: { groupId: g.id, first: { pick: 3, reason: '不选' } } } },
    { revealed: ['partial', g.id] }, // skipped after revealing the next opening
  ]) {
    const profile = { ...p, ...extra }
    assert.deepEqual(unseenCases(source, all, profile, lookup).map(t => t.id), ['further', 'unseen'])
    assert.equal(similarCase(source, all, profile, lookup).id, exact.id)
    assert.equal(similarCase(source, [source, ...others, overlap], profile, lookup), undefined)
  }
})
