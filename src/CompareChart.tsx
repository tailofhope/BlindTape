import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Pin } from 'lucide-react'
import { N, boardNames, changeClass, judgmentDate, signed } from './engine.ts'
import { deltaPct } from './quotes.ts'
import { capitalAt } from './capital.ts'
import { auctionAt, hasIntraday } from './intraday.ts'
import { MinuteReplay } from './MarketStrip.tsx'
import { Modal } from './ui.tsx'
import type { CompareGroup, strengthRows } from './compare.ts'
import type { Tape } from './types'

const span = 30
const after = 3
const slots = span + after
const when = (i: number) => i === span - 1 ? '判断日' : i < span ? '前 ' + (span - 1 - i) + ' 日'
  : i === span ? '次日' : '第 ' + (i - span + 1) + ' 日'
const lots = (v: number) => v >= 1e4 ? (v / 1e4).toFixed(1) + ' 万手' : v.toLocaleString('zh-CN') + ' 手'
const size = (v?: number) => v == null ? '暂无' : v.toLocaleString('zh-CN', { maximumFractionDigits: 1 }) + ' 亿'

function Change({ value }: { value: number }) {
  return <b className={changeClass(value)}>{signed(value)}</b>
}

function Opening({ gap, auction }: { gap: number; auction?: number }) {
  const shown = Number(gap.toFixed(2))
  return (
    <div className="cmp-opening">
      <span className="cmp-gap" title="次日开盘价相对判断日收盘价的变化">
        次日<b className={changeClass(shown)}>{shown > 0 ? '高开' : shown < 0 ? '低开' : '平开'} <strong>{Math.abs(shown).toFixed(2)}%</strong></b>
      </span>
      {auction != null && <span>09:25 竞价量 {auction.toLocaleString('zh-CN')} 手</span>}
    </div>
  )
}

// Price and volume share a scale across all three panels. The base for volume
// stays fixed at the five sessions before T, including after the reveal.
function visible(tape: Tape, opening: boolean, revealed: boolean) {
  const prefix = tape.bars.slice(0, revealed ? N + after : N)
  const base = prefix[N - 1][4]
  const volumeBase = prefix.slice(N - 6, N - 1).reduce((a, b) => a + b[5], 0) / 5
  const bars = prefix.slice(N - span).map(([, o, h, l, c, v], i) => ({
    o: deltaPct(o, base), h: deltaPct(h, base), l: deltaPct(l, base), c: deltaPct(c, base),
    change: deltaPct(c, prefix[i + N - span - 1][4]), fiveDay: deltaPct(c, prefix[i + N - span - 5][4]),
    volume: v, height: volumeBase ? v / volumeBase : 0,
  }))
  return {
    bars,
    gap: opening ? deltaPct(tape.bars[N][1], base) : undefined,
  }
}
type Series = ReturnType<typeof visible>

function domain(series: Series[]) {
  const bars = series.flatMap((s) => s.bars)
  const levels = series.map((s) => s.gap ?? 0)
  const low = Math.min(...levels, ...bars.map((b) => b.l))
  const high = Math.max(...levels, ...bars.map((b) => b.h))
  const step = [1, 2, 5, 10, 15, 20, 25, 50, 100].find((n) => n * 4 >= high - low) ?? Math.ceil((high - low) / 4)
  const ticks: number[] = []
  for (let i = Math.ceil(low / step); i <= Math.floor(high / step); i++) ticks.push(i * step)
  return { low, range: high - low || 1, ticks, volumeMax: Math.max(1, ...bars.map((b) => b.height)) }
}

function Candles({ data, scale, cursor, hover, lock, label }: {
  data: Series
  scale: ReturnType<typeof domain>
  cursor: number | null
  hover: (i: number | null) => void
  lock: (i: number) => void
  label: string
}) {
  const el = useRef<HTMLDivElement>(null)
  const [box, resize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([e]) => resize(e.contentRect))
    observer.observe(el.current!)
    return () => observer.disconnect()
  }, [])
  const { width, height } = box
  const axis = width >= 235
  const right = width - (axis ? 39 : 1)
  const volumeBottom = height - (axis ? 21 : 1)
  const base = volumeBottom * .76
  // Leave a separate column for the opening print so it cannot be mistaken for a candle.
  const open = data.gap
  const dx = open == null ? (right - 1) / slots : (right - 1 - (axis ? 42 : 18)) / span
  const body = Math.max(1, dx * .69)
  const x = (i: number) => 1 + (i + .5) * dx
  const index = (clientX: number) => {
    const offset = clientX - el.current!.getBoundingClientRect().left
    return Math.max(0, Math.min(data.bars.length - 1, Math.floor((offset - 1) / dx)))
  }
  const y = (pct: number) => base - 8 - (pct - scale.low) / scale.range * (base - 16)
  const edge = 1 + span * dx
  const openX = (edge + right) / 2
  return (
    <div className="compare-plot" ref={el} tabIndex={0}
      aria-label={label + ' 走势，按左右方向键同步查看三图，按 Esc 回到判断日'}
      onPointerMove={(e) => { if (e.pointerType !== 'touch') hover(index(e.clientX)) }}
      onPointerLeave={() => hover(null)}
      onPointerCancel={() => hover(null)}
      onClick={(e) => lock(index(e.clientX))}
    >
      {width > 40 && height > 40 && (
        <svg width={width} height={height} role="img" aria-label={label + ' 日 K 与成交量'}>
          <rect x={edge} width={right - edge} height={volumeBottom}
            fill={data.bars.length > span || open != null ? 'var(--future)' : 'var(--soft)'} />
          {scale.ticks.map((tick) => (
            <g key={tick}>
              <line y1={y(tick)} y2={y(tick)} x2={right} stroke="var(--line)" strokeDasharray="3 3" />
              {axis && <text x={width} y={y(tick) + 4} textAnchor="end">{tick}%</text>}
            </g>
          ))}
          <line y1={base} y2={base} x2={right} stroke="var(--line)" />
          {data.bars.map(({ o, h, l, c, height }, i) => {
            const color = c >= o ? 'var(--red)' : 'var(--green)'
            const vol = height / scale.volumeMax * (volumeBottom - base - 5)
            return (
              <g className="candle" key={i} fill={color}>
                <line x1={x(i)} x2={x(i)} y1={y(h)} y2={y(l)} stroke={color} />
                <rect x={x(i) - body / 2} y={y(Math.max(o, c))} width={body} height={Math.max(1, y(Math.min(o, c)) - y(Math.max(o, c)))} />
                <rect x={x(i) - body / 2} y={volumeBottom - vol} width={body} height={vol} opacity=".82" />
              </g>
            )
          })}
          {open != null && (
            <g className="cmp-open-mark">
              <line x1={edge} x2={edge} y2={volumeBottom} stroke="var(--line-strong)" />
              <circle cx={openX} cy={y(open)} r={5.4} stroke="var(--surface)" strokeWidth={1.8}
                fill={open > 0 ? 'var(--red)' : open < 0 ? 'var(--green)' : 'var(--secondary)'} />
              {axis && <text x={openX} y={height - 4} textAnchor="middle">开盘</text>}
            </g>
          )}
          {axis && [0, 14, span - 1].map((i) => (
            <text key={i} x={x(i)} y={height - 4} textAnchor={i === 0 ? 'start' : i === span - 1 ? 'end' : 'middle'}>{when(i)}</text>
          ))}
          {axis && data.bars.length > span && <text x={width} textAnchor="end" y={height - 4}>第 3 日</text>}
          {cursor !== null && (
            <g>
              <line x1={x(cursor)} x2={x(cursor)} y2={volumeBottom} stroke="var(--subtle)" strokeDasharray="3 2" />
              <circle cx={x(cursor)} cy={y(data.bars[cursor].c)} r={3} fill="var(--ink)" stroke="var(--surface)" />
            </g>
          )}
        </svg>
      )}
    </div>
  )
}

type Rows = ReturnType<typeof strengthRows>

function Outcome({ tape, row }: { tape: Tape; row: Rows[number] }) {
  const [open, toggle] = useState(false)
  const [day, pickDay] = useState(1)
  const paths = useMemo(() => tape.bars.slice(N - 1, N + 3).map(b => hasIntraday(tape.symbol, b[0])), [tape])
  const minute = paths[day]
  return (
    <div className="cmp-outcome">
      <div className="cmp-path" aria-label="相对判断日收盘的累计涨跌幅">
        {row.cumulative.map((v, i) => (
          <span key={i} data-day={i + 1}>第 {i + 1} 日累计<Change value={v} /></span>
        ))}
      </div>
      <div className="cmp-open-review">
        <span>次日开盘 <Change value={row.gap} /></span>
        <span>开盘到收盘 <Change value={row.move} /></span>
        {paths[1] && <button className="plain cmp-minute" onClick={() => toggle(true)}>查看分时回放</button>}
      </div>
      {open && minute && <Modal label={tape.name + ' · 分时回放'} className="market-detail" onClose={() => toggle(false)}>
        <div className="filters row">
          {paths.map((path, i) => <button key={i} disabled={!path} aria-pressed={day === i}
            onClick={() => pickDay(i)}>{when(span - 1 + i)}</button>)}
        </div>
        <MinuteReplay key={day} symbol={tape.symbol} date={tape.bars[N - 1 + day][0]} base={tape.bars[N - 1 + day][1]} />
      </Modal>}
    </div>
  )
}

export function CompareChart({ group, opening, rows, legacy, pick, first }: {
  group: CompareGroup
  opening: boolean
  rows?: Rows
  legacy: boolean
  pick?: number
  first?: number
}) {
  const [hover, track] = useState<number | null>(null)
  const [locked, pin] = useState<number | null>(null)
  const revealed = !!rows
  const series = useMemo(() => group.tapes.map((t) => visible(t, opening, revealed)), [group, opening, revealed])
  const scale = domain(series)
  const cursor = locked ?? hover
  const a = cursor ?? span - 1
  const last = series[0].bars.length - 1
  const shift = (n: number) => pin(Math.max(0, Math.min(last, a + n)))
  return (
    <div className="cmp-charts" onKeyDown={(e) => {
      if ((e.target as HTMLElement).closest('dialog')) return
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        shift(e.key === 'ArrowLeft' ? -1 : 1)
      } else if (e.key === 'Escape') { pin(null); track(null) }
    }}>
      <div className="row between cmp-legend">
        <div className="row">
          <span>日 K · 判断日收盘为 0%</span>
          {opening && <span><i className="cmp-dot" />次日开盘</span>}
          {revealed && <span><i className="cmp-window" />随后 3 个交易日</span>}
        </div>
        <div className="row cmp-cursor">
          <span>{locked !== null && <Pin size={12} />}三图联动</span>
          <button aria-label="前一交易日" disabled={a === 0} onClick={() => shift(-1)}><ChevronLeft size={15} /></button>
          <strong>{when(a)}</strong>
          <button aria-label="后一交易日" disabled={a === last} onClick={() => shift(1)}><ChevronRight size={15} /></button>
          <button onClick={() => { pin(null); track(null) }}>回到判断日</button>
        </div>
      </div>
      <div className="cmp-grid">
        {group.tapes.map((tape, i) => {
          const data = series[i]
          const bar = data.bars[a]
          const cap = capitalAt(tape.symbol, judgmentDate(tape))
          const label = 'ABC'[i]
          const auction = opening ? auctionAt(tape.symbol, tape.bars[N][0]) : undefined
          const today = <span className="cmp-today">{when(a)}涨跌 <Change value={bar.change} /></span>
          const row = rows?.[i]
          const tied = rows?.some((other, j) => j !== i && other.rank === row?.rank)
          const winner = !legacy && row?.rank === 1 && row.cumulative[2] > 0
          return (
            <section key={i} className={'card cmp-stock' + (pick === i ? ' chosen' : '')} aria-label={'候选 ' + label}>
              <div className="row cmp-name">
                <b className="cmp-id">{label}</b>
                <h3>{revealed ? tape.name : boardNames[tape.board]}</h3>
                {!revealed && first === i && <span className="cmp-tag">初选</span>}
                {data.gap != null ? (
                  <Opening gap={data.gap} auction={auction} />
                ) : row ? (
                  <div className="cmp-strength">
                    {!legacy && <span className="cmp-rank" data-rank={row.rank} data-winner={winner}>
                      {tied ? '并列' : ''}第 {row.rank} 名
                    </span>}
                    <span>三日涨跌 <Change value={row.cumulative[2]} /></span>
                  </div>
                ) : today}
              </div>
              <div className="cmp-cap">
                <span>流通市值 <b>{size(cap?.float)}</b></span><span>总市值 <b>{size(cap?.total)}</b></span>
                {revealed && (first === i || pick === i) && <span className="cmp-tag">
                  {first === i && pick === i ? '初选 · 复选' : first === i ? '初选' : '复选'}
                </span>}
              </div>
              <Candles data={data} scale={scale} cursor={cursor} hover={track}
                lock={(v) => pin(v === locked ? null : v)} label={label} />
              <div className="cmp-metrics cmp-tape">
                {(opening || revealed) && today}
                <span>成交量<b>{lots(bar.volume)}</b></span>
                <span title="当日成交量相对于判断日之前 5 日均量">相对量<b>{bar.height.toFixed(2)} 倍</b></span>
                {!opening && !revealed && <span>近 5 日涨跌<Change value={bar.fiveDay} /></span>}
              </div>
              {row && <Outcome tape={tape} row={row} />}
            </section>
          )
        })}
      </div>
    </div>
  )
}
