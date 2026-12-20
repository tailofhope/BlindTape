import test from 'node:test'
import assert from 'node:assert/strict'
import bank from '../src/data/cases.json' with { type: 'json' }
import replays from '../src/data/replays.json' with { type: 'json' }
import records from '../src/data/intradayExtremes.json' with { type: 'json' }
import minutes from '../src/data/intraday.json' with { type: 'json' }
import { hasFullReplay } from '../src/drills.ts'
import { visibleMinutes } from '../src/intraday.ts'
import { visibleExtremes } from '../src/intradayExtremes.ts'
import { rawPrice } from '../src/lots.ts'

const tapes = [...bank, ...replays].filter(hasFullReplay)
const fixture = (symbol, day) => tapes.find(t => t.symbol === symbol &&
  t.bars.slice(60).some(b => b[0] === day)).bars.find(b => b[0] === day)

test('the open is a point and each visible interval can reveal both wicks without reading any later record', () => {
  const code = '688017', day = '2026-10-27'
  const [, open] = fixture(code, day)
  const original = records[code][day]
  let through = 0
  try {
    records[code][day] = new Proxy(original, {
      get(target, key) {
        assert.ok(Math.abs(Number(key)) <= through, 'read unrevealed tick ' + String(key))
        return target[key]
      },
      ownKeys() { throw Error('enumerated unrevealed ticks') },
    })
    assert.deepEqual(visibleExtremes(code, day, [open]), { high: open, low: open })
    // Original 09:35 close was 285.85. Its high and low are both outside
    // the candle body. The first high is only superseded at 09:40.
    for (const [tick, upper, lower] of [[1, 288.68, 281], [2, 289.61, 281], [3, 291.78, 281],
      [4, 291.78, 281], [5, 291.78, 281], [6, 295.20, 281]]) {
      through = tick
      const { prices } = visibleMinutes(code, day, open, tick)
      const { high, low } = visibleExtremes(code, day, prices)
      assert.equal(rawPrice(code, day, open, high), upper)
      assert.equal(rawPrice(code, day, open, low), lower)
    }
  } finally {
    records[code][day] = original
  }
})

test('matching raw prices retain the exact visible endpoint instead of a rounding wick', () => {
  for (const [code, day, tick, side] of [
    ['688017', '2026-11-02', 20, 'high'],
    ['600009', '2026-12-03', 26, 'low'],
  ]) {
    const [, open] = fixture(code, day)
    const { prices } = visibleMinutes(code, day, open, tick)
    assert.equal(visibleExtremes(code, day, prices)[side], prices.at(-1))
  }
})

test('a missing session falls back to the supplied prices without modifying them', () => {
  const prices = Object.freeze([42, 40, 43, 41])
  assert.deepEqual(visibleExtremes('688017', '2026-10-25', prices), { high: 43, low: 40 })
  assert.deepEqual(visibleExtremes('unknown', '2026-10-27', prices), { high: 43, low: 40 })
})

test('every complete exercise has nonshrinking cent ranges containing all revealed prices and ending at the daily extremes', () => {
  assert.deepEqual(Object.keys(records).sort(), Object.keys(minutes).sort())
  for (const [symbol, days] of Object.entries(minutes)) {
    assert.deepEqual(Object.keys(records[symbol]).sort(), Object.keys(days).sort())
  }
  for (const { symbol, bars } of tapes) {
    for (const [date, open, dailyHigh, dailyLow] of bars.slice(60)) {
      const { prices } = visibleMinutes(symbol, date, open, 48)
      const yuan = p => rawPrice(symbol, date, open, p)
      let upper = yuan(open), lower = upper
      for (let tick = 1; tick <= 48; tick++) {
        const prefix = prices.slice(0, tick + 1)
        const { high, low } = visibleExtremes(symbol, date, prefix)
        assert.ok(high >= Math.max(...prefix) && low <= Math.min(...prefix))
        assert.ok(yuan(high) >= upper && yuan(low) <= lower)
        upper = yuan(high)
        lower = yuan(low)
      }
      assert.equal(upper, yuan(dailyHigh))
      assert.equal(lower, yuan(dailyLow))
    }
  }
})
