import { useLayoutEffect, useRef } from 'react'
import { BookOpen, PencilRuler, X } from 'lucide-react'
import { allStudies } from './engine.ts'
import { patterns, type Pattern } from './patterns.ts'
import { studyGuide, type StudyKey } from './studyGuide.ts'
import { toolNames, type Tool } from './drawings.ts'
import type { Preferences } from './types'
import type { Quotes } from './quotes'

const drawingGuide = {
  trend: {
    look: '点两次或按住拖动，连接两个高点或两个低点。实线只覆盖选中的一段。',
    check: '先找同方向的转折点，再看中间有没有明显穿线。相隔太近的两点容易夸大斜率。',
    drill: '连接两次回调的低点。第二个低点比第一个高吗？',
  },
  ray: {
    look: '选两个不同交易日的高点或低点。实线连接两点，虚线沿同一斜率向右延伸。',
    check: '先用两个已知的点画线，再观察第三次接近这条线时的收盘位置。',
    drill: '连接前两个低点，把线延伸到第三个低点。它偏离了多少？',
  },
  horizontal: {
    look: '在主图点一次，穿过所选价位画一条横线。可以用前高标压力，用前低标支撑。',
    check: '靠近影线端点时会自动贴近最高或最低价。按住 Alt 可自由选价。',
    drill: '标出最近一个前高。之后有几次盘中越过，收盘却回到线下？',
  },
  box: {
    look: '选两个对角，框出一段价格反复波动的区域。左右是交易日，上下是价格边界。',
    check: '先确定沿影线还是实体画边界，两边用同一标准。看离开区间后收盘能否留在外面。',
    drill: '框住一段横盘，比较区间内和离开区间时的成交量。',
  },
}

export type Lesson = Pattern | Tool | StudyKey
const groups = ['笑傲股市', '蜡烛图', '缠论', '指标', '画线'] as const
const topics = (group: typeof groups[number]): Lesson[] =>
  group === '指标' ? Object.keys(studyGuide) as StudyKey[]
    : group === '画线' ? Object.keys(toolNames) as Tool[]
    : patterns.filter((p) => p.group === group)
const isTool = (v: Lesson): v is Tool => typeof v === 'string' && Object.hasOwn(toolNames, v)
const name = (l: Lesson) => typeof l !== 'string' ? l.name : isTool(l) ? toolNames[l] : studyGuide[l].name

function Illustration({ pattern, tool }: { pattern?: Pattern; tool: Tool }) {
  const sample = pattern ?? patterns.find((p) => p.name === (tool === 'box' ? '平底' : '上升底'))!
  const { bars, band } = sample
  const [from, p, to, q] = pattern ? sample.guide
    : tool === 'box' ? [3, 120, 11, 109] : tool === 'horizontal' ? [0, 115, 14, 115] : [4, 93, 8, 101]
  const low = Math.min(...bars.map((b) => b[2]))
  const high = Math.max(...bars.map((b) => b[1]))
  const step = Math.min(36, 252 / bars.length)
  const x = (i: number) => 134 + (i - (bars.length - 1) / 2) * step
  const y = (v: number) => 82 - (v - low) / (high - low) * 72
  const width = Math.min(16, step * .62)
  const zone = band || tool === 'box'
  return (
    <figure>
      <svg viewBox="0 0 268 92" role="img" aria-label={(pattern?.name ?? toolNames[tool]) + '画线示意'}>
        {bars.map(([o, h, l, c], i) => (
          <g key={i} color={c >= o ? 'var(--red)' : 'var(--green)'}>
            <path d={'M' + x(i) + ' ' + y(h) + 'V' + y(l)} stroke="currentColor" strokeWidth={1.25} />
            <rect x={x(i) - width / 2} width={width} y={y(Math.max(o, c))}
              height={Math.max(1.6, Math.abs(y(o) - y(c)))} fill="currentColor" />
          </g>
        ))}
        <g className="guide-line" fill="none" stroke="currentColor" strokeWidth={1.6}>
          {zone ? (
            <rect x={x(from)} y={y(p)} width={x(to) - x(from)} height={y(band?.[0] ?? q) - y(p)}
              fill="currentColor" fillOpacity={.1} />
          ) : (
            <>
              <line x1={x(from)} y1={y(p)} x2={x(to)} y2={y(q)} strokeDasharray={tool === 'horizontal' ? '4 2' : undefined} />
              {tool === 'ray' && <line x1={x(to)} y1={y(q)} x2={x(bars.length - 1)}
                y2={y(q + (bars.length - 1 - to) * (q - p) / (to - from))} strokeDasharray="4 3" />}
            </>
          )}
          <circle cx={x(from)} cy={y(p)} r={3} fill="var(--surface)" />
          <circle cx={x(to)} cy={y(band?.[0] ?? q)} r={3} fill="var(--surface)" />
        </g>
      </svg>
      <figcaption>{pattern?.group === '笑傲股市' ? '周线示意 · 练习图为日线' : '画线示意'}</figcaption>
    </figure>
  )
}

type GuideProps = {
  lesson: Lesson
  learn: (l?: Lesson) => void
  day: string
  average?: number
  data: Quotes
  index: number
  prefs: Preferences
  setPrefs: (p: Partial<Preferences>) => void
  draw: (t: Tool) => void
}
export function ChartGuide({ lesson, learn, day, data, index, prefs, setPrefs, draw, average }: GuideProps) {
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    if (window.matchMedia('(max-width: 855px)').matches) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [])
  const category = typeof lesson !== 'string' ? lesson.group : isTool(lesson) ? '画线' : '指标'
  const pattern = typeof lesson !== 'string' ? lesson : undefined
  const tool = isTool(lesson) ? lesson : pattern?.band ? 'box' : pattern?.line
  const key = typeof lesson === 'string' && !isTool(lesson) ? lesson : undefined
  const study = key && studyGuide[key]
  const readingPrefs = key === 'MA' && average && prefs.averages.includes(average)
    ? { ...prefs, averages: [average] } : prefs
  const [, open, high, low, close] = data.bars[index]
  const { look, check, drill } = pattern ?? study ?? drawingGuide[tool!]
  const hidden = (k: StudyKey): Partial<Preferences> | undefined => {
    if (k === 'benchmark' && !prefs.benchmark) return { benchmark: 'sh' }
    if (k === 'MA' && !prefs.averages.length) return { averages: [20] }
    const subplot = allStudies.find((s) => s === k)
    if (subplot && !prefs.studies.includes(subplot)) return { studies: [...prefs.studies, subplot] }
  }
  const enable = key && hidden(key)
  return (
    <aside ref={ref} className="card chart-guide" aria-label="盘面图解">
      <div className="row between guide-top">
        <h2 className="row"><BookOpen size={18} />盘面图解</h2>
        <button className="icon" aria-label="关闭图解" title="关闭图解" onClick={() => learn()}><X /></button>
      </div>
      <div className="guide-groups" role="group" aria-label="图解分类">
        {groups.map((g) => <button key={g} aria-label={g === '画线' ? '画线图解' : g} aria-pressed={g === category}
          onClick={() => learn(topics(g)[0])}>{g}</button>)}
      </div>
      <div className="guide-topics" role="group" aria-label={category + '图解'}>
        {topics(category).map((l) => <button key={name(l)} aria-pressed={lesson === l}
          onClick={() => learn(l)}>{name(l)}</button>)}
      </div>
      <div className="guide-content">
        {tool && <Illustration pattern={pattern} tool={tool} />}
        {study && (
          <div className="study-reading">
            <small>{day} · 移动光标查看当日读数</small>
            <b>{study.reading(data, index, readingPrefs)}</b>
          </div>
        )}
        <div className="guide-explain">
          <p><b>{name(lesson)}</b>{look}</p>
          <p><b>再看</b>{check}</p>
          {category === '画线' && <small>打开画线工具后，点线选中，拖动圆点调整。Esc 取消。</small>}
        </div>
      </div>
      {category === '蜡烛图' && (
        <div className="candle-reading">
          <b>{day}</b>
          <span>实体 {Math.abs(close - open).toFixed(2)}</span>
          <span>上影 {(high - Math.max(open, close)).toFixed(2)}</span>
          <span>下影 {(Math.min(open, close) - low).toFixed(2)}</span>
        </div>
      )}
      <div className="guide-drill">
        <p><b>试一试</b>{drill}</p>
        {tool && (
          <button onClick={() => {
            draw(tool)
            if (window.matchMedia('(max-width: 855px)').matches) {
              ref.current?.previousElementSibling?.scrollIntoView({ block: 'nearest' })
            }
          }}>
            <PencilRuler size={15} />画{toolNames[tool]}
          </button>
        )}
        {enable && <button onClick={() => setPrefs(enable)}>{lesson === 'benchmark' ? '叠加上证综指'
          : lesson === 'MA' ? '显示 MA20' : '显示' + name(lesson)}</button>}
      </div>
    </aside>
  )
}
