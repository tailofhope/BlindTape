import assert from 'node:assert/strict'
import test from 'node:test'
import { anchorAt, geometry, readDrawings } from '../src/drawings.ts'

const scale = {
  x: (i) => 10 + i * 20,
  y: (price) => 10 + (150 - price) * 2,
  dx: 20, right: 90, first: 10, base: 210, top: 150, bottom: 50,
}
const bars = [
  ['', 105, 120, 100, 115, 1],
  ['', 108, 110, 107, 109, 1],
  ['', 110, 110, 110, 110, 1],
]
const a = { i: 0, price: 100 }
const b = { i: 2, price: 110 }

test('only the visible main panel accepts anchors, excluding the blank future, axes and studies', () => {
  const at = (x, y) => anchorAt(x, y, scale, bars, false)
  assert.deepEqual(at(0, 10), { i: 0, price: 150 })
  assert.deepEqual(at(19, 210), { i: 0, price: 50 })
  assert.deepEqual(at(21, 110), { i: 1, price: 100 })
  assert.deepEqual(at(59, 90), b)
  for (const [x, y] of [[-1, 90], [10, 9], [10, 211], [60, 90], [70, 90], [91, 90]]) {
    assert.equal(at(x, y), undefined)
  }
  assert.equal(anchorAt(10, 90, scale, [], true), undefined)
  assert.equal(anchorAt(NaN, 90, scale, bars, true), undefined)
  assert.equal(anchorAt(10, NaN, scale, bars, false), undefined)
  assert.equal(anchorAt(10, 90, { ...scale, dx: 0 }, bars, true), undefined)
  assert.equal(anchorAt(10, 10, { ...scale, base: 10 }, bars, true), undefined)
})

test('snapping uses the nearer wick in the same session, within five screen pixels, unless disabled', () => {
  assert.deepEqual(anchorAt(10, 65, scale, bars, true), { i: 0, price: 120 })
  assert.deepEqual(anchorAt(10, 64, scale, bars, true), { i: 0, price: 123 })
  assert.deepEqual(anchorAt(10, 114, scale, bars, true), a)
  assert.deepEqual(anchorAt(10, 114, scale, bars, false), { i: 0, price: 98 })
  assert.deepEqual(anchorAt(30, 94, scale, bars, true), { i: 1, price: 107 })
  assert.deepEqual(anchorAt(30, 92, scale, bars, true), { i: 1, price: 110 })
  assert.deepEqual(anchorAt(50, 95, scale, bars, true), b)
})

test('a trend stops at its second anchor and a ray continues right with the same slope in either click order', () => {
  for (const [start, end] of [[a, b], [b, a]]) {
    const points = { a: start, b: end }
    const segment = geometry({ tool: 'trend', ...points }, scale)
    assert.equal(segment.path, 'M10 110L50 90')
    assert.equal(segment.extension, undefined)
    const ray = geometry({ tool: 'ray', ...points }, scale)
    assert.equal(ray.path, segment.path)
    assert.equal(ray.extension, 'M50 90L90 70')
    assert.equal(geometry({ tool: 'box', ...points }, scale).path, 'M10 110H50V90H10Z')
  }
  assert.equal(geometry({ tool: 'horizontal', a }, scale).path, 'M0 110H90')
  assert.equal(geometry({ tool: 'ray', a, b: { i: 2, price: 95 } }, scale).extension, 'M50 120L90 130')
})

test('resizing and rescaling after a reveal preserve trading sessions and normalized prices', () => {
  const resized = {
    ...scale,
    x: (i) => 5 + i * 10,
    y: (price) => 10 + (160 - price) * 3,
    right: 55, dx: 10, top: 160, base: 340,
  }
  const saved = { tool: 'ray', a, b }
  assert.deepEqual(geometry(saved, resized), { path: 'M5 190L25 160', extension: 'M25 160L55 115' })
  assert.deepEqual(anchorAt(25, 160, resized, bars, false), b)
  assert.equal(geometry(saved, scale).extension, 'M50 90L90 70')
})

test('restoration accepts old profiles and filters broken or unrevealed anchors without removing valid neighbors', () => {
  assert.deepEqual(readDrawings(undefined, 3), [])
  assert.deepEqual(readDrawings({}, 3), [])
  const line = { tool: 'horizontal', a }
  const valid = [line, ...['trend', 'box', 'ray'].map((tool) => ({ tool, a: b, b: a }))]
  const broken = [
    null, {}, { tool: 'toString', a, b }, { tool: 'unknown', a, b },
    { tool: ['trend'], a, b }, { tool: { toString: null }, a, b },
    { tool: 'trend', a }, { tool: 'box', a, b: { i: 0, price: 110 } },
    { tool: 'ray', a, b: { i: 3, price: 100 } },
    ...[{ i: -1 }, { i: 0.5 }, { price: null }, { price: Infinity }, { price: '100' }]
      .map((bad) => ({ ...line, a: { ...a, ...bad } })),
  ]
  assert.deepEqual(readDrawings([line, ...broken, ...valid.slice(1)], 3), valid)
  assert.deepEqual(readDrawings(valid, 2), [line])
  assert.deepEqual(readDrawings(valid, 0), [])
})
