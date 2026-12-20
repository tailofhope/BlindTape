import { useId, useMemo, useRef, useState, type PointerEvent } from 'react'
import {
  CircleHelp, Minus, MoveUpRight, Redo2, Slash, Square, Trash2, Undo2, X,
} from 'lucide-react'
import {
  anchorAt, geometry, readDrawings, toolNames, type Anchor, type Drawing, type PlotScale, type Tool,
} from './drawings.ts'
import type { Bar } from './types'

const icons = { trend: Slash, ray: MoveUpRight, horizontal: Minus, box: Square }
const instructions = {
  trend: '点选两处高点或低点，连接成线',
  ray: '点选两处，向右延伸',
  horizontal: '点一下标记支撑或压力',
  box: '点选两个对角，框出区间',
}

export function useDrawingTools(saved: Drawing[] | undefined, count: number, save: (items: Drawing[]) => void) {
  const items = useMemo(() => readDrawings(saved, count), [saved, count])
  const [open, show] = useState(false)
  const [tool, choose] = useState<Tool>()
  const [start, setStart] = useState<Anchor>()
  const [selected, select] = useState<number>()
  const [past, back] = useState<Drawing[][]>([])
  const [future, forward] = useState<Drawing[][]>([])
  const reset = (next?: Tool) => {
    choose(next)
    setStart(undefined)
    select(undefined)
  }
  const begin = (next?: Tool) => {
    show(true)
    reset(next)
  }
  const close = () => {
    show(false)
    reset()
  }
  const commit = (next: Drawing[], index?: number) => {
    back([...past.slice(-49), items])
    forward([])
    save(next)
    reset()
    select(index)
  }
  const undo = () => {
    if (start) return setStart(undefined)
    if (!past.length) return
    forward([...future, items])
    save(past[past.length - 1])
    back(past.slice(0, -1))
    reset()
  }
  const redo = () => {
    if (!future.length) return
    back([...past, items])
    save(future[future.length - 1])
    forward(future.slice(0, -1))
    reset()
  }
  const remove = () => commit(items.filter((_, i) => i !== selected))
  return {
    open, tool, start, setStart, items, selected, select, begin, close, reset, commit, undo, redo, remove,
    canUndo: !!(past.length || start), canRedo: !!future.length && !start,
  }
}

export type DrawingTools = ReturnType<typeof useDrawingTools>

export function DrawingBar({ tools, help, begin }: {
  tools: DrawingTools
  help: (tool: Tool) => void
  begin: (tool?: Tool) => void
}) {
  const { tool, selected, items, start } = tools
  const hint = start ? (tool === 'box' ? '点选另一角' : '点选另一天完成画线')
    : tool ? instructions[tool] : selected !== undefined ? '拖动圆点调整位置'
    : items.length ? '点线可调整或删除' : '选工具，在主图上画线'
  return (
    <div className="drawing-bar" role="group" aria-label="画线工具">
      {(Object.keys(toolNames) as Tool[]).map((t) => {
        const Icon = icons[t]
        return (
          <button key={t} aria-label={toolNames[t]} aria-pressed={tool === t}
            title={toolNames[t] + ' · ' + instructions[t]} onClick={() => begin(tool === t ? undefined : t)}>
            <Icon size={15} /><span>{toolNames[t]}</span>
          </button>
        )
      })}
      <button aria-label="画线说明" title="画线说明" onClick={() => help(tool ?? items[selected ?? -1]?.tool ?? 'trend')}>
        <CircleHelp size={15} />
      </button>
      <span className="draw-hint" role="status">{hint}</span>
      <button aria-label="撤销画线" title="撤销" disabled={!tools.canUndo} onClick={tools.undo}><Undo2 size={16} /></button>
      <button aria-label="重做画线" title="重做" disabled={!tools.canRedo} onClick={tools.redo}><Redo2 size={16} /></button>
      <button aria-label={selected === undefined ? '清空画线' : '删除选中画线'}
        title={selected === undefined ? '清空画线（可撤销）' : '删除选中画线'}
        disabled={!items.length} onClick={() => selected === undefined ? tools.commit([]) : tools.remove()}>
        <Trash2 size={15} />
      </button>
      <button aria-label="收起画线工具" title="收起画线工具" onClick={tools.close}><X size={16} /></button>
    </div>
  )
}

type Handle = { index: number; end: 'a' | 'b' }
type Gesture = { id: number; origin: Anchor; handle?: Handle }
function move(d: Drawing, end: Handle['end'], p: Anchor): Drawing {
  if (d.tool === 'horizontal') return { ...d, a: p }
  const other = end === 'a' ? d.b : d.a
  return p.i === other.i ? d : { ...d, [end]: p }
}

export function DrawingLayer({ tools, scale, bars, unit = 1 }: { tools: DrawingTools; scale: PlotScale; bars: Bar[]; unit?: number }) {
  const { x, y, right, first, base } = scale
  const { items, open, tool, start, selected } = tools
  const clip = useId()
  const [cursor, point] = useState<Anchor>()
  const [gesture, drag] = useState<Gesture>()
  const ref = useRef<SVGGElement>(null)
  const location = (e: PointerEvent) => {
    const bounds = ref.current!.ownerSVGElement!.getBoundingClientRect()
    return anchorAt(e.clientX - bounds.left, e.clientY - bounds.top, scale, bars, !e.altKey)
  }
  const down = (e: PointerEvent, handle?: Handle) => {
    e.stopPropagation()
    const origin = location(e)
    if (e.button || !e.isPrimary || !origin) return
    ref.current!.setPointerCapture(e.pointerId)
    drag({ id: e.pointerId, origin, handle })
    point(origin)
  }
  const up = (e: PointerEvent) => {
    if (gesture?.id !== e.pointerId) return
    drag(undefined)
    point(undefined)
    const p = location(e)
    if (!p) return
    const { origin, handle } = gesture
    if (handle) {
      const d = items[handle.index]
      if (!d || handle.index !== selected || (origin.i === p.i && origin.price === p.price)) return
      const next = move(d, handle.end, p)
      if (d !== next) tools.commit(items.map((item, i) => i === handle.index ? next : item), handle.index)
    } else if (tool === 'horizontal') {
      tools.commit([...items, { tool, a: p }], items.length)
    } else if (tool) {
      const a = start ?? origin
      if (a.i === p.i) tools.setStart(a)
      else tools.commit([...items, { tool, a, b: p }], items.length)
    }
  }
  const anchor = start ?? gesture?.origin
  const draft: Drawing | undefined = cursor && tool === 'horizontal'
    ? { tool, a: cursor }
    : cursor && tool && anchor && cursor.i !== anchor.i ? { tool, a: anchor, b: cursor } : undefined
  const draw = (item: Drawing, i: number) => {
    const { handle } = gesture ?? {}
    const d = handle?.index === i && cursor ? move(item, handle.end, cursor) : item
    const { path, extension } = geometry(d, scale)
    const editable = open && !tool
    const active = editable && i === selected
    const pick = (e: PointerEvent) => {
      e.stopPropagation()
      if (!e.button && e.isPrimary) tools.select(i)
    }
    const dot = (p: Anchor, end: Handle['end']) => (
      <g transform={'translate(' + x(p.i) + ' ' + y(p.price) + ')'} className="draw-handle"
        onPointerDown={(e) => down(e, { index: i, end })}>
        <circle r={10} stroke="none" fill="transparent" />
        <circle r={4} fill="var(--surface)" strokeWidth={1.8} />
      </g>
    )
    return (
      <g key={i} data-drawing={i < 0 ? undefined : d.tool} aria-label={toolNames[d.tool]}
        className={active ? 'editing' : ''} opacity={i < 0 ? .7 : 1}>
        <path d={path} fill={d.tool === 'box' ? 'currentColor' : 'none'} fillOpacity={.08} />
        {extension && <path d={extension} strokeDasharray="5 3" />}
        {editable && <path d={path + (extension ?? '')} className="draw-hit" onPointerDown={pick} />}
        {active && dot(d.a, 'a')}
        {active && d.tool !== 'horizontal' && dot(d.b, 'b')}
      </g>
    )
  }
  const label = cursor ?? (selected === undefined ? undefined : items[selected]?.a)
  const text = label && (label.price * unit).toFixed(2)
  const width = Math.max(48, (text?.length ?? 0) * 7 + 8)
  const labelX = label && x(label.i) < right / 2 ? right - width : 0
  return (
    <g className="draw-layer" ref={ref} fill="none" stroke="currentColor" strokeWidth={1.55}
      onPointerMove={(e) => {
        if (e.isPrimary && (tool || gesture)) {
          e.stopPropagation()
          point(location(e))
        }
      }}
      onPointerUp={up}
      onPointerLeave={() => point(undefined)}
      onPointerCancel={() => { drag(undefined); point(undefined) }}>
      <clipPath id={clip}><rect x={0} y={first} width={right} height={base - first} /></clipPath>
      <g clipPath={'url(#' + clip + ')'}>
        {items.map(draw)}
        {draft && draw(draft, -1)}
        {tool && anchor && <circle cx={x(anchor.i)} cy={y(anchor.price)} r={3.5} fill="var(--surface)" />}
        {tool && cursor && (
          <>
            <path d={'M' + x(cursor.i) + ' ' + first + 'V' + base + 'M0 ' + y(cursor.price) + 'H' + right}
              strokeDasharray="2 3" strokeWidth={1} opacity={.5} />
            <circle cx={x(cursor.i)} cy={y(cursor.price)} r={3.5} fill="var(--surface)" />
          </>
        )}
        {label && (tool || selected !== undefined) && (
          <g transform={'translate(' + labelX + ' ' + Math.max(first + 10, Math.min(base - 10, y(label.price))) + ')'} stroke="none">
            <rect y={-9} width={width} height={18} rx={4} fill="currentColor" />
            <text x={width / 2} y={4} textAnchor="middle" style={{ fill: 'var(--surface)' }}>{text}</text>
          </g>
        )}
        {tool && <rect x={0} y={first} width={right} height={base - first} stroke="none"
          pointerEvents="all" onPointerDown={(e) => down(e)} />}
      </g>
    </g>
  )
}
