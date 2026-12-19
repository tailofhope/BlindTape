import type { Bar } from './types'

export const toolNames = { trend: '趋势线', ray: '延长线', horizontal: '水平线', box: '矩形' }
export type Tool = keyof typeof toolNames
export type Anchor = { i: number; price: number }
export type Drawing =
  | { tool: 'horizontal'; a: Anchor }
  | { tool: Exclude<Tool, 'horizontal'>; a: Anchor; b: Anchor }

export type PlotScale = {
  x: (i: number) => number
  y: (price: number) => number
  dx: number
  right: number
  first: number
  base: number
  top: number
  bottom: number
}

// Store trading sessions and normalized prices so annotations follow the candles
// through resizes, changes to indicators and daily reveals.
export function readDrawings(saved: Drawing[] | undefined, count: number): Drawing[] {
  const valid = (p: Anchor) => Number.isInteger(p?.i) && p.i >= 0 && p.i < count && Number.isFinite(p.price)
  if (!Array.isArray(saved)) return []
  return saved.filter((d) => d && typeof d.tool === 'string' && Object.hasOwn(toolNames, d.tool) && valid(d.a) &&
    (d.tool === 'horizontal' || (valid(d.b) && d.a.i !== d.b.i)))
}

export function anchorAt(px: number, py: number, scale: PlotScale, bars: Bar[], snap: boolean): Anchor | undefined {
  const { x, y, dx, right, first, base, top, bottom } = scale
  if (!Number.isFinite(px) || !Number.isFinite(py)) return
  if (px < 0 || px > right || py < first || py > base || dx <= 0 || base <= first) return
  const i = Math.max(0, Math.round((px - x(0)) / dx))
  if (i >= bars.length) return
  const price = top - ((py - first) / (base - first)) * (top - bottom)
  if (snap) {
    const [, , high, low] = bars[i]
    const closest = Math.abs(price - high) <= Math.abs(price - low) ? high : low
    if (Math.abs(y(closest) - py) <= 5) return { i, price: closest }
  }
  return { i, price }
}

// A ray always continues towards later sessions, regardless of click order.
export function geometry(d: Drawing, { x, y, right }: PlotScale) {
  if (d.tool === 'horizontal') return { path: 'M0 ' + y(d.a.price) + 'H' + right }
  const [a, b] = d.a.i < d.b.i ? [d.a, d.b] : [d.b, d.a]
  const x1 = x(a.i), y1 = y(a.price), x2 = x(b.i), y2 = y(b.price)
  if (d.tool === 'box') return { path: `M${x1} ${y1}H${x2}V${y2}H${x1}Z` }
  const path = `M${x1} ${y1}L${x2} ${y2}`
  const extension = d.tool === 'ray' && x1 !== x2
    ? `M${x2} ${y2}L${right} ${y2 + (right - x2) * (y2 - y1) / (x2 - x1)}` : undefined
  return { path, extension }
}
