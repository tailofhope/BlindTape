import assert from 'node:assert/strict'
import test from 'node:test'
import { capitalAt } from '../src/capital.ts'
import bank from '../src/data/cases.json' with { type: 'json' }
import market from '../src/data/market.json' with { type: 'json' }
import snapshot from '../src/data/capital.json' with { type: 'json' }

test('historical close caps distinguish total and circulating A shares, in 亿元', () => {
  assert.deepEqual(capitalAt('000858', '2019-01-02'), { total: 1938.48, float: 1895.61 })
  assert.deepEqual(capitalAt('000858', '2026-12-18'), { total: 2955.84, float: 2955.77 })
  assert.deepEqual(capitalAt('688981', '2026-12-18'), { total: 10287.85, float: 2403.71 })
  assert.deepEqual(capitalAt('920185', '2025-09-30'), { total: 372.02, float: 366.03 })
  assert.deepEqual(capitalAt('920185', '2026-12-18'), { total: 186.21, float: 183.37 })
})

test('a missing date, suspension or unknown symbol cannot borrow an earlier or later capitalization', () => {
  assert.ok(capitalAt('600009', '2021-06-09'))
  assert.equal(capitalAt('600009', '2021-06-10'), undefined)
  assert.equal(capitalAt('688981', '2020-07-15'), undefined)
  assert.ok(capitalAt('688981', '2020-07-16'))
  assert.equal(capitalAt('920185', '2021-11-12'), undefined)
  assert.ok(capitalAt('920185', '2021-11-15'))
  assert.equal(capitalAt('000858', '2018-12-28'), undefined)
  assert.equal(capitalAt('000858', '2026-12-19'), undefined)
  assert.equal(capitalAt('000858', '2025-02-30'), undefined)
  assert.equal(capitalAt('000000', '2026-12-18'), undefined)
  assert.equal(capitalAt('constructor', '2026-12-18'), undefined)
})

test('the snapshot uses the same calendar and covers every stock session in the built-in exercises', () => {
  assert.deepEqual(snapshot.dates, Object.keys(market).sort())
  const symbols = new Set()
  for (const tape of bank) {
    if (tape.kind !== 'stock') continue
    symbols.add(tape.symbol)
    for (const [day] of tape.bars) {
      const cap = capitalAt(tape.symbol, day)
      assert.ok(cap?.total >= cap?.float && cap?.float > 0, tape.symbol + ' ' + day)
    }
  }
  assert.deepEqual(Object.keys(snapshot.bySymbol).sort(), [...symbols].sort())
})
