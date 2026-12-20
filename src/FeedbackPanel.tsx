import { ArrowRight, ChevronRight } from 'lucide-react'
import { N, changeClass, signed } from './engine.ts'
import { OpeningContext } from './MarketStrip.tsx'
import { openingBackdrop } from './context.ts'
import {
  feedbackLabels, openingReading, openingReference, referenceLabels,
  type Feedback, type WalkDraft, type WalkRow, type WalkSummary,
} from './walk.ts'
import type { Tape } from './types'
import './feedback.css'

const choices = Object.keys(feedbackLabels) as Feedback['choice'][]
const references = Object.keys(referenceLabels) as Feedback['reference'][]
function Rate({ n }: { n: number }) {
  return <b className={changeClass(n)}>{signed(n)}</b>
}

function relative(open: number, sh: number, sz: number) {
  const diff = (v: number) => Math.round(open * 100) - Math.round(v * 100)
  if (diff(sh) > 0 && diff(sz) > 0) return '开盘涨跌幅高于两项指数'
  if (diff(sh) < 0 && diff(sz) < 0) return '开盘涨跌幅低于两项指数'
  if (!diff(sh) && !diff(sz)) return '开盘涨跌幅与两项指数持平'
  if (!diff(sh) || !diff(sz)) return '开盘涨跌幅与' + (!diff(sh) ? '上证' : '深成') + '持平'
  return '开盘涨跌幅介于两项指数之间'
}

function Comparison({ tape, i, feedback }: { tape: Tape; i: number; feedback: Feedback }) {
  const { level } = openingReference(tape, i, feedback.reference)
  const bar = tape.bars[N + i]
  const side = (value: number) => value === level ? '持平' : value > level ? '在上方' : '在下方'
  return <small>以{referenceLabels[feedback.reference]}为参照，开盘{side(bar[1])}，收盘{side(bar[4])}。</small>
}

type PanelProps = {
  draft: WalkDraft
  tape: Tape
  edit: (v: Partial<WalkDraft>) => void
  advance: () => void
}

function AtOpen({ tape, draft, edit }: PanelProps) {
  const i = draft.decisions.length
  const { price: openPrice, gap } = openingReading(tape, i)
  const index = N + i
  const market = openingBackdrop(tape, index)
  const reference = draft.reference ?? 'close'
  const ref = openingReference(tape, i, reference)
  const yesterday = tape.bars[index - 1]
  const open = tape.bars[index][1]
  const position = open > yesterday[2] ? '高于昨日高点' : open < yesterday[3] ? '低于昨日低点' : '在昨日价格区间内'
  return <>
    <div className="walk-position">
      <div className="row between">
        <span className="feedback-gap">较昨收 <Rate n={gap} /></span>
        <span>开盘价 <b>{openPrice.toFixed(2)}</b></span>
      </div>
      <OpeningContext tape={tape} index={index} />
      <small>{market && relative(gap, market.sh, market.sz) + '，'}开盘价{position}。</small>
    </div>
    <div>
      <div className="row between"><h3>对照关键价位</h3><small>与图表同一折算口径</small></div>
      <div className="feedback-levels" role="group" aria-label="开盘参考位">
        {references.map(r => (
          <button key={r} aria-label={referenceLabels[r]} aria-pressed={r === reference} onClick={() => edit({ reference: r })}>
            {referenceLabels[r]}<b>{openingReference(tape, i, r).price.toFixed(2)}</b>
          </button>
        ))}
      </div>
      <small className="feedback-offset" aria-live="polite">
        {ref.distance === 0 ? '开盘与' + referenceLabels[reference] + '持平' :
          '开盘' + (ref.distance > 0 ? '高于' : '低于') + referenceLabels[reference] + ' ' + Math.abs(ref.distance).toFixed(2) + '%'}
      </small>
    </div>
    <div>
      <h3>看到这个开盘，你怎么选？</h3>
      {draft.note.trim() && <p className="feedback-prior">收盘时关注 · {draft.note}</p>}
      <div className="walk-actions" role="group" aria-label="开盘选择">
        {choices.map(choice => <button key={choice} aria-pressed={draft.choice === choice}
          onClick={() => edit({ choice })}>{feedbackLabels[choice]}</button>)}
      </div>
    </div>
    <label className="walk-note">
      <span>选择理由 <small>选填</small></span>
      <textarea aria-label="选择理由" maxLength={200} placeholder="什么信号让你做出这个选择？"
        value={draft.reason ?? ''} onChange={e => edit({ reason: e.target.value })} />
    </label>
  </>
}

export function FeedbackPanel(props: PanelProps) {
  const { draft, advance } = props
  const day = draft.decisions.length
  return (
    <section className="card walk-panel feedback-panel opening-panel" aria-label="开盘反馈">
      <div className="walk-body">
        <div>
          <div className="row between">
            <h2>第 {day + 1} 天开盘</h2>
            <small>已推演 {day} / {draft.total} 日</small>
          </div>
          <div className="walk-progress" aria-hidden="true">
            {Array.from({ length: draft.total }, (_, i) => <i key={i} className={i < day ? 'done' : i === day ? 'now' : ''} />)}
          </div>
        </div>
        <AtOpen {...props}/>
      </div>
      <div className="walk-submit">
        <small>仅记录意向，本次不交易，原仓位不变</small>
        <button className="primary" disabled={!draft.choice} onClick={advance}>
          揭晓收盘 <ArrowRight size={18}/>
        </button>
      </div>
    </section>
  )
}

export function FeedbackSummary({ decisions }: Pick<WalkRow, 'decisions'>) {
  return <div className="walk-position">
    <div className="walk-balances">
      {choices.map(c => <div key={c}>{feedbackLabels[c]}<b>{decisions.filter(d => d.feedback?.choice === c).length} 次</b></div>)}
    </div>
    <small>按实际开盘和收盘比较日内走势。选择不计盈亏。</small>
  </div>
}

export function FeedbackRow({ tape, i, feedback, note, step, locate }: {
  tape: Tape; i: number; feedback: Feedback; note: string; step: WalkSummary['steps'][number]; locate: (day: number) => void
}) {
  return (
    <li className="feedback-row">
      <button onClick={() => locate(i + 1)}>
        <strong>第 {i + 1} 天 · {feedbackLabels[feedback.choice]}</strong>
        <ChevronRight size={14} />
      </button>
      <div className="row">开盘较昨收 <Rate n={step.gap} />　开盘到收盘 <Rate n={step.intraday} /></div>
      <Comparison tape={tape} i={i} feedback={feedback} />
      {step.floating !== undefined && <small>原仓位不变 · 持仓浮动 <Rate n={step.floating} /></small>}
      {note && <p>收盘时关注 · {note}</p>}
      {feedback.reason && <p>{feedback.reason}</p>}
    </li>
  )
}
