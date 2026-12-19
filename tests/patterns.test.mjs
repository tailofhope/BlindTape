import assert from 'node:assert/strict'
import test from 'node:test'
import { patterns } from '../src/patterns.ts'

const example = (name) => patterns.find((p) => p.name === name)

test('each study sketch has valid candles, a drawable guide and a practice prompt', () => {
  assert.equal(new Set(patterns.map((p) => p.name)).size, patterns.length)
  for (const { name, bars, line, guide, drill } of patterns) {
    for (const [open, high, low, close] of bars) {
      assert.ok(low <= Math.min(open, close) && Math.max(open, close) <= high && high > low, name)
    }
    const [from, a, to, b] = guide
    assert.ok(bars[from] && bars[to] && from < to, name)
    assert.equal(a === b, line === 'horizontal', name)
    const low = Math.min(...bars.map((bar) => bar[2]))
    const high = Math.max(...bars.map((bar) => bar[1]))
    assert.ok(a >= low && a <= high && b >= low && b <= high, name)
    assert.match(drill, /？$/)
  }
})

test('base examples show resistance at the relevant peak, or rising support through three lows', () => {
  for (const name of ['带柄杯', '双底', '平底']) {
    const { bars, guide: [i, price] } = example(name)
    assert.equal(bars[i][1], price)
    assert.ok(bars[i - 1][1] < price && bars[i + 1][1] < price)
    assert.ok(bars.at(-1)[3] > price)
  }
  const { bars, guide: [from, a, to, b] } = example('上升底')
  const lows = bars.map((bar) => bar[2])
  const troughs = lows.flatMap((v, i) => v < lows[i - 1] && v < lows[i + 1] ? [i] : [])
  assert.equal(troughs.length, 3)
  for (const i of troughs) assert.equal(lows[i], a + ((b - a) * (i - from)) / (to - from))
})

test('engulfing compares bodies and both star patterns mark the first body midpoint', () => {
  for (const name of ['看涨吞没', '看跌吞没']) {
    const { bars, guide } = example(name)
    const [a, , , b] = bars.at(-3)
    const [c, , , d] = bars.at(-2)
    assert.equal(guide[1], a)
    assert.ok(name === '看涨吞没' ? c < b && b < a && a < d : d < a && a < b && b < c)
  }
  for (const name of ['启明星', '黄昏星']) {
    const { bars, guide: [i, midpoint] } = example(name)
    assert.equal(midpoint, (bars[i][0] + bars[i][3]) / 2)
    assert.ok(name === '启明星' ? bars[i + 2][3] > midpoint : bars[i + 2][3] < midpoint)
  }
})

test('Chan stroke joins opposite fractals with an independent bar, and the center spans three moves', () => {
  const { bars, guide: [i, a, j, b] } = example('笔')
  assert.ok(j - i >= 4)
  assert.equal(a, bars[i][2])
  assert.equal(b, bars[j][1])
  for (const k of [1, 2]) {
    assert.ok(bars[i][k] < bars[i - 1][k] && bars[i][k] < bars[i + 1][k])
    assert.ok(bars[j][k] > bars[j - 1][k] && bars[j][k] > bars[j + 1][k])
  }
  const { bars: moves, band, guide } = example('中枢')
  const legs = [moves.slice(0, 4), moves.slice(3, 7), moves.slice(6, 9)]
  const floor = Math.max(...legs.map((leg) => Math.min(...leg.map((bar) => bar[2]))))
  const ceiling = Math.min(...legs.map((leg) => Math.max(...leg.map((bar) => bar[1]))))
  assert.ok(floor < ceiling)
  assert.deepEqual(band, [floor, ceiling])
  assert.equal(guide[1], ceiling)
})
