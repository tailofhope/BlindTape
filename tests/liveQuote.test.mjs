import assert from 'node:assert/strict'
import { test } from 'node:test'
import bank from '../src/data/cases.json' with { type: 'json' }
import replays from '../src/data/replays.json' with { type: 'json' }
import minutes from '../src/data/intraday.json' with { type: 'json' }
import { hasFullReplay } from '../src/drills.ts'
import { N } from '../src/engine.ts'
import { hasIntraday, visibleMinutes } from '../src/intraday.ts'
import { formingBar, liveQuote, replayPriceUnit } from '../src/liveQuote.ts'
import { priceReadout, quotes } from '../src/quotes.ts'
import { rawPrice } from '../src/lots.ts'
import { studyGuide } from '../src/studyGuide.ts'
import { liveReading, simulate } from '../src/walk.ts'

const pool = [...bank, ...replays].filter(hasFullReplay)
const fixture = (symbol, date) => pool.find(t => t.symbol === symbol && t.bars.slice(N).some(b => b[0] === date))
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, actual + ' vs ' + expected)
function quote(tape, day, tick) {
  const [date, open] = tape.bars[N + day - 1]
  const { prices, volumes } = visibleMinutes(tape.symbol, date, open, tick)
  return liveQuote(tape, day, prices, volumes)
}

test('the one-based replay day exposes a raw price and cumulative lots without reading the current daily answer', () => {
  const t = fixture('688017', '2026-10-27')
  assert.deepEqual(quote(t, 1, 0), { price: 281.08, volume: 0, turnover: null })
  const prefix = liveReading(t, 0, { tick: 3, fills: [] }, simulate(t, []))
  const today = new Proxy(t.bars[N], {
    get(row, key) {
      assert.equal(key, '0', 'only the date may be read from the current daily bar')
      return row[key]
    },
  })
  const shortened = { ...t, bars: [...t.bars.slice(0, N), today] }
  const q = liveQuote(shortened, 1, prefix.prices, prefix.volumes)
  assert.equal(q.price, 288.89)
  assert.equal(q.price, prefix.account.price)
  assert.equal(q.volume, 26298.75)
  near(q.turnover, 2629875 / (537.16e8 / 293) * 100)
  assert.equal(quote(t, 1, 24).volume, 61332.55)
  assert.equal(quote(t, 1, 25).volume, 62292.37)
  assert.equal(quote(t, 1, 48).volume, 94104.49)
  assert.throws(() => liveQuote(t, 0, prefix.prices, prefix.volumes))
  assert.throws(() => liveQuote(t, 1, prefix.prices, [...prefix.volumes, 1]))
})

test('auction shares are visible at the open and already included in the first interval', () => {
  const t = fixture('601318', '2026-12-18')
  const open = quote(t, 10, 0)
  assert.equal(open.price, 53.42)
  assert.equal(open.volume, 2300)
  near(open.turnover, 230000 / (5698.87e8 / 53.46) * 100)
  const first = quote(t, 10, 1)
  assert.equal(first.volume, 27456.99)
  near(first.turnover, 2745699 / (5698.87e8 / 53.46) * 100)
  assert.equal(quote(t, 10, 48).volume, 445371.33)
  for (const [tick, expected] of [[0, 2300], [1, 27456.99]]) {
    const { prices, quote } = liveReading(t, 9, { tick, fills: [] }, simulate(t, []))
    const data = quotes(t, 9, formingBar(t, 9, prices, quote.volume))
    assert.equal(data.volume.at(-1), expected)
    assert.ok(data.vol5.at(-1) > 0)
  }
})

test('one developing candle drives the quote, indicators and volume without revealing daily answers', () => {
  const t = fixture('688017', '2026-10-27')
  const before = quotes(t, 0)
  const today = new Proxy(t.bars[N], { get(row, key) {
    assert.ok(key === '0' || key === '1', 'only the date and opening price may be read')
    return row[key]
  } })
  const visible = { ...t, bars: [...t.bars.slice(0, N), today] }
  const summary = simulate(visible, [])
  const unit = replayPriceUnit(visible, 1)
  const prefs = { averages: [5], benchmark: 'sz' }
  for (const tick of [0, 1, 3, 24, 25, 47]) {
    const { prices, quote } = liveReading(visible, 0, { tick, fills: [] }, summary)
    const data = quotes(visible, 0, formingBar(visible, 0, prices, quote.volume))
    const yuan = priceReadout(data, unit)
    assert.equal(data.bars.length, N + 1)
    assert.deepEqual(data.bars.slice(0, N), before.bars)
    assert.deepEqual(data.sessions.slice(0, N), before.sessions)
    for (const field of ['market', 'marketAmount', 'market5']) assert.deepEqual(data[field], before[field])
    assert.equal(data.sessions[N].forming, true)
    assert.equal(data.sessions[N].limitUp, false)
    assert.equal(yuan.bars[N][4].toFixed(2), quote.price.toFixed(2))
    if (!tick) {
      assert.deepEqual(yuan.bars[N].slice(1, 5).map(v => v.toFixed(2)), Array(4).fill('281.08'))
      assert.equal(data.volume[N], null)
      assert.equal(data.vol5[N], null)
      assert.equal(data.sessions[N].volumeRatio, null)
    } else {
      if (tick === 1) assert.deepEqual(yuan.bars[N].slice(1, 5).map(v => v.toFixed(2)),
        ['281.08', '288.68', '281.00', '285.85'])
      assert.equal(data.volume[N], quote.volume)
      near(data.vol5[N], data.volume.slice(-5).reduce((a, b) => a + b) / 5)
      near(data.sessions[N].volumeRatio, quote.volume / before.vol5.at(-1))
    }
    near(yuan.ma[0].values[N], yuan.prices.slice(-5).reduce((a, b) => a + b) / 5)
    for (const card of Object.values(studyGuide)) {
      assert.doesNotMatch(card.reading(yuan, N, prefs), /NaN|undefined|Infinity/)
    }
  }
  const closed = liveReading(t, 0, { tick: 48, fills: [] }, summary)
  const final = quotes(t, 1)
  assert.equal(final.bars.length, N + 1)
  assert.equal(final.sessions[N].forming, false)
  assert.equal(final.volume[N], closed.quote.volume)
  near(closed.quote.turnover, final.volume[N] * 100 / (537.16e8 / 293) * 100)
})

test('prior float uses the actual prior close across adjustment changes, including a missing prior path', () => {
  const full = fixture('601899', '2026-08-21')
  near(quote(full, 2, 3).turnover, 55190527 / (7056.11e8 / 34.25) * 100)
  const t = fixture('002475', '2026-07-20')
  assert.equal(hasIntraday(t.symbol, t.bars[N - 1][0]), false)
  near(quote(t, 1, 3).turnover, 20918324 / (4252.21e8 / 58.05) * 100)
  const bars = t.bars.slice()
  bars[N - 1] = ['2000-01-01', ...bars[N - 1].slice(1)]
  const missing = quote({ ...t, bars }, 1, 3)
  assert.equal(missing.price, 59.31)
  assert.equal(missing.volume, 209183.24)
  assert.equal(missing.turnover, null)
})

test('all full replay days agree with the account and the sum of the original unrounded share counts', () => {
  let sessions = 0, supplements = 0
  for (const t of pool) {
    const initial = simulate(t, [])
    for (let i = 0; i < 10; i++) {
      const [date] = t.bars[N + i]
      const data = liveReading(t, i, { tick: 48, fills: [] }, initial)
      const q = liveQuote(t, i + 1, data.prices, data.volumes)
      assert.equal(q.price, data.account.price)
      assert.equal(data.quote.volume, t.bars[N + i][5])
      assert.equal(q.volume, minutes[t.symbol][date][1].reduce((a, b) => a + b, 0) / 100)
      assert.ok(Number.isFinite(q.turnover) && q.turnover > 0)
      if (!hasIntraday(t.symbol, t.bars[N + i - 1][0])) supplements++
      sessions++
    }
  }
  assert.equal(sessions, 7260)
  assert.equal(supplements, 67)
})

test('replay chart uses the current open, never the current daily answer or a future adjustment', () => {
  const t = fixture('688050', '2026-07-23')
  const daily = quotes(t, 3)
  const [date, open] = t.bars[N + 3]
  const bar = new Proxy([date, open], { get(row, key) {
    assert.ok(key === '0' || key === '1', 'only date and opening print are known')
    return row[key]
  } })
  const visible = { ...t, bars: [...t.bars.slice(0, N + 3), bar] }
  const unit = replayPriceUnit(visible, 4)
  const yuan = priceReadout(daily, unit)
  assert.equal(daily.prices.at(-1).toFixed(2), '81.01')
  assert.equal(yuan.prices.at(-1).toFixed(2), '41.00')
  assert.equal(yuan.bars.at(-1)[4].toFixed(2), '41.00')
  const print = liveReading(visible, 3, { tick: 9, fills: [] }, simulate(t, []))
  assert.equal(print.quote.price, 40.45)
  assert.equal(print.move.toFixed(2), '-1.34')
  assert.equal((print.prices.at(-1) / t.bars[0][4] * 100 * unit).toFixed(2), '40.45')
  near(yuan.ma[0].values.at(-1), daily.ma[0].values.at(-1) * unit)
  near(yuan.sessions.at(-1).delta, daily.sessions.at(-1).delta * unit)
  near(yuan.macd.at(-1), daily.macd.at(-1) * unit)
  for (const field of ['rsi', 'volume', 'marketAmount']) assert.equal(yuan[field], daily[field])
  assert.equal(yuan.sessions.at(-1).percent, daily.sessions.at(-1).percent)
  const compare = data => studyGuide.benchmark.reading(data, N - 1, { benchmark: 'sh' })
  assert.equal(compare(yuan), compare(daily))
  assert.equal(priceReadout(daily), daily)
})

test('historical prices roll to the new basis only after that session opens', () => {
  const t = fixture('601899', '2026-08-21')
  const prior = { ...t, bars: t.bars.slice(0, N + 1) }
  const daily = quotes(prior, 1)
  const close = unit => priceReadout(daily, unit).prices.at(-1).toFixed(2)
  assert.equal(close(replayPriceUnit(prior, 1)), '34.25')
  assert.equal(close(replayPriceUnit(t, 2)), '33.83')
  const missing = fixture('002475', '2026-07-20')
  const initial = { ...missing, bars: missing.bars.slice(0, N) }
  assert.equal(priceReadout(quotes(initial, 0), replayPriceUnit(initial, 0)).prices.at(-1).toFixed(2), '58.05')
})

test('one fixed yuan scale per day matches every tradeable price and closing print', () => {
  let count = 0
  for (const t of pool) {
    assert.ok(replayPriceUnit(t, 0) > 0)
    for (let day = 1; day <= 10; day++) {
      const [date, open] = t.bars[N + day - 1]
      const unit = replayPriceUnit(t, day)
      for (const p of visibleMinutes(t.symbol, date, open, 48).prices) {
        assert.equal((p / t.bars[0][4] * 100 * unit).toFixed(2), rawPrice(t.symbol, date, open, p).toFixed(2))
        count++
      }
    }
  }
  assert.equal(count, 355740)
})
