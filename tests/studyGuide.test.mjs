import assert from 'node:assert/strict'
import test from 'node:test'
import bank from '../src/data/cases.json' with { type: 'json' }
import { initial, N } from '../src/engine.ts'
import { quotes } from '../src/quotes.ts'
import { studyGuide } from '../src/studyGuide.ts'

const tape = bank[0]
const { prefs } = initial(tape.id)
const q = quotes(tape, 10)

test('study cards only read through the cursor and keep the selected tape anonymous', () => {
  for (const i of [0, 17, N - 1, N + 4]) {
    const prefix = Object.fromEntries(Object.entries(q).map(([k, series]) => [
      k,
      k === 'ma'
        ? series.map(({ n, values }) => ({ n, values: values.slice(0, i + 1) }))
        : series.slice(0, i + 1),
    ]))
    for (const lesson of Object.values(studyGuide)) {
      const reading = lesson.reading(q, i, prefs)
      assert.equal(lesson.reading(prefix, i, prefs), reading, lesson.name)
      assert.doesNotMatch(reading, /NaN|undefined|Infinity|20\d\d-\d\d-\d\d/)
      assert.ok(!reading.includes(tape.name) && !reading.includes(tape.symbol))
    }
  }
})

test('examples follow the displayed average and benchmark, with defaults for hidden indicators', () => {
  const i = N - 1
  const ma = (averages) => studyGuide.MA.reading(q, i, { ...prefs, averages })
  assert.match(ma([5, 20]), /MA20 /)
  assert.ok(ma([60]).includes('MA60 ' + q.ma[3].values[i].toFixed(2)))
  assert.equal(ma([]), ma([20]))
  const compare = (benchmark) => studyGuide.benchmark.reading(q, i, { ...prefs, benchmark })
  assert.equal(compare(undefined), compare('sh'))
  assert.match(compare('sh'), /上证/)
  const sz = (q.market[i].sz / q.market[0].sz - 1) * 100
  assert.ok(compare('sz').includes('深成 ' + (sz > 0 ? '+' : '') + sz.toFixed(2) + '%'))
})

test('volume example distinguishes prior five days from the current-inclusive volume line', () => {
  const i = N - 1
  const ratio = (start) => (q.volume[i] * 5 / q.volume.slice(start, start + 5).reduce((a, b) => a + b)).toFixed(2)
  assert.equal(studyGuide.VOL.reading(q, i, prefs), `量比 ${ratio(i - 5)} · 当日量为 MA5 的 ${ratio(i - 4)} 倍`)
  assert.doesNotMatch(studyGuide.VOL.reading({ sessions: [{ volumeRatio: null }], vol5: [0], volume: [0] }, 0, prefs), /NaN|Infinity/)
})

test('market guide reports RMB turnover and MA5 separately from the stock volume in lots', () => {
  const guide = studyGuide.MARKET
  assert.equal(guide.name, '大盘成交额')
  const data = { marketAmount: [1.9e12, 935e9], market5: [990e9, null] }
  assert.equal(guide.reading(data, 0, prefs), '沪深 1.90 万亿元 · MA5 9900 亿元')
  assert.equal(guide.reading(data, 1, prefs), '沪深 9350 亿元 · MA5 —')
})

test('the limit example follows the chart flag even for identical percentage changes', () => {
  const sessions = [{ percent: 10, limitUp: false }, { percent: 10, limitUp: true }]
  assert.match(studyGuide.limitUp.reading({ sessions }, 0, prefs), /无涨停标记/)
  assert.match(studyGuide.limitUp.reading({ sessions }, 1, prefs), /估算收盘涨停/)
})

test('RSI descriptions agree with the displayed precision at both reference lines', () => {
  const read = (v) => studyGuide.RSI.reading({ rsi: [v] }, 0, prefs)
  assert.doesNotMatch(read(29.999), /低于 30/)
  assert.doesNotMatch(read(70.001), /高于 70/)
  assert.match(read(29.99), /低于 30/)
  assert.match(read(70.01), /高于 70/)
})
