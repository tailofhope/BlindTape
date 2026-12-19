import { ArrowRight, ChevronRight, Eye, LogIn, LogOut, Pause, ShieldMinus, Target } from 'lucide-react'
import { changeClass, signed } from './engine.ts'
import type { Tape } from './types'
import {
  actions, actionText, dayLabel, decisionFrom, planLevels, reading, walkReview,
  type Decision, type WalkDraft, type WalkRow, type WalkSummary,
} from './walk.ts'

const icons = { buy: LogIn, watch: Eye, hold: Pause, stop: ShieldMinus, take: Target, sell: LogOut }
const hints = {
  watch: '还缺哪个信号？出现什么变化才考虑买入？',
  hold: '今天的量价还支持原来的买入理由吗？',
  buy: '为什么现在买入？什么情况会让你退出？',
  stop: '哪个信号让你的买入理由失效了？',
  take: '什么变化让你决定收下这段涨幅？',
  sell: '今天为什么决定离场？',
}

function Rate({ value }: { value: number }) {
  return <b className={changeClass(value)}>{signed(value)}</b>
}

function planText(d: Decision) {
  return [d.stop && '止损 −' + d.stop + '%', d.take && '止盈 +' + d.take + '%'].filter(Boolean).join('　')
}

function execution(s: WalkSummary['steps'][number]) {
  if (s.blocked) return '未模拟成交，仓位不变'
  if (!s.trade) return s.floating === undefined ? '空仓观望' : '继续持有'
  const { price, change } = s.trade
  return change === undefined ? '开盘买入 ' + price.toFixed(2) : '开盘卖出 ' + price.toFixed(2) + ' · 本笔 ' + signed(change)
}

type Locate = (day: number) => void
function Journal({ decisions, summary, locate }: { decisions: Decision[]; summary: WalkSummary; locate: Locate }) {
  return (
    <ol className="walk-journal">
      {decisions.map((d, i) => {
        const step = summary.steps[i]
        return (
          <li key={i}>
            <div className="row between">
              <button aria-label={'定位决策日 ' + dayLabel(i)} onClick={() => locate(i)}>
                <strong>{dayLabel(i)}　{actionText[d.action]}</strong>
              </button>
              <button aria-label={'定位执行日 ' + dayLabel(i + 1)} onClick={() => locate(i + 1)}>
                <small>{dayLabel(i + 1)}　<Rate value={step.move} />　量比 {step.volume?.toFixed(2) ?? '—'}</small>
              </button>
            </div>
            {d.note && <p>{d.note}</p>}
            {d.action === 'buy' && planText(d) && <small>{planText(d)}</small>}
            <small>
              {execution(step)}
              {step.floating !== undefined && <> · 浮动 <Rate value={step.floating} /></>}
              {step.signal && <em>已达{actionText[step.signal]}线</em>}
            </small>
          </li>
        )
      })}
    </ol>
  )
}

type PanelProps = {
  draft: WalkDraft
  summary: WalkSummary
  tape: Tape
  edit: (v: Partial<WalkDraft>) => void
  advance: () => void
  locate: Locate
}

export function WalkPanel({ draft, summary, tape, edit, advance, locate }: PanelProps) {
  const { decisions, action, total } = draft
  const day = decisions.length
  const last = summary.steps.at(-1)
  const entry = summary.entry
  const { move, volume } = reading(tape, day)
  const decision = decisionFrom(draft, summary)
  const levels = planLevels(summary, decisions)
  const ending = day + 1 === total
  return (
    <section className={'card walk-panel' + (last?.signal || (last && action === 'buy') ? ' with-plan' : '')} aria-label="逐日决策">
      <div className="walk-body">
        <div>
          <div className="row between">
            <h2>{day ? dayLabel(day) + ' 收盘' : '起始日 · T'}</h2>
            {day ? <small>已推演 {day} / {total} 日</small> : (
              <div className="walk-length" role="group" aria-label="推演天数">
                {([5, 10] as const).map((n) => (
                  <button key={n} aria-pressed={n === total} onClick={() => edit({ total: n })}>{n} 日</button>
                ))}
              </div>
            )}
          </div>
          <div className="walk-progress" aria-hidden="true">
            {Array.from({ length: total }, (_, i) => <i key={i} className={i < day ? 'done' : i === day ? 'now' : ''} />)}
          </div>
          <div className="row walk-quote">
            今日涨跌 <Rate value={move} /><i className="vline" />量比 <b>{volume?.toFixed(2) ?? '—'}</b>
          </div>
        </div>
        <div className="walk-position" aria-live="polite">
          <div className="row between">
            <h3>{entry ? '持仓中' : '空仓'}</h3>
            {entry && <small>成本 {entry.price.toFixed(2)} · 已持有 {day - entry.day + 1} 日</small>}
            {!entry && <small>模拟账户</small>}
          </div>
          <div className="walk-balances">
            <div>本轮盈亏<Rate value={summary.change} /></div>
            <div>持仓浮动{last?.floating !== undefined ? <Rate value={last.floating} /> : <b>—</b>}</div>
            <div>最大回撤<Rate value={summary.drawdown} /></div>
          </div>
          {(levels?.stop || levels?.take) && <small className="walk-plan">
            {levels.stop && <span>止损 {levels.stop.toFixed(2)}（−{decisions[entry!.day - 1].stop}%）</span>}
            {levels.take && <span>止盈 {levels.take.toFixed(2)}（+{decisions[entry!.day - 1].take}%）</span>}
          </small>}
          {last?.signal && <strong className="walk-alert">收盘已达{actionText[last.signal]}线，是否按计划离场？</strong>}
          {last && <details className="walk-log">
            <summary><ChevronRight size={14} />上次 · {execution(last)}<span>回看</span></summary>
            <Journal decisions={decisions} summary={summary} locate={locate} />
          </details>}
        </div>
        <div>
          <div className="row between">
            <h3>明天怎么做？</h3>
            <small>{ending ? '最后一次决策' : '每次推进 1 天'}</small>
          </div>
          <div className="walk-actions">
            {actions(last?.floating).map((k) => {
              const Icon = icons[k]
              return (
                <button key={k} aria-pressed={action === k} onClick={() => edit({ action: k })}>
                  <Icon size={19} />{actionText[k]}
                </button>
              )
            })}
          </div>
          {action === 'buy' && (
            <div className="walk-plan-edit">
              <div className="row between"><b>退出计划</b><small>选填 · 收盘提醒，不自动卖出</small></div>
              <div className="row">
                {(['stop', 'take'] as const).map((k) => (
                  <label key={k}>
                    {actionText[k]} {k === 'stop' ? '−' : '+'}
                    <input aria-label={actionText[k] + '幅度'} inputMode="decimal" placeholder="—" maxLength={6}
                      value={draft[k]} onChange={(e) => edit({ [k]: e.target.value })} />%
                  </label>
                ))}
              </div>
              {!decision && <small role="alert" className="red">请填正数，最多两位小数，止损幅度需小于 100%。</small>}
            </div>
          )}
        </div>
        <label className="walk-note">
          <span>决策依据 <small>选填</small></span>
          <textarea aria-label="决策依据" maxLength={200} value={draft.note} onChange={(e) => edit({ note: e.target.value })}
            placeholder={hints[action ?? (entry ? 'hold' : 'watch')]} />
        </label>
      </div>
      <div className="walk-submit">
        <small>{ending ? '次日开盘模拟执行，期末持仓按收盘价估值' : '次日开盘模拟执行，揭晓后不能修改'}</small>
        <button className="primary" disabled={!decision} onClick={advance}>
          {action && actionText[action] + ' · '}{ending ? '揭晓并复盘' : '推进到 ' + dayLabel(day + 1)}
          <ArrowRight size={18} />
        </button>
      </div>
    </section>
  )
}

export function WalkResult({ row, history, onNext, reflect, locate }: {
  row: WalkRow
  history: boolean
  onNext: () => void
  reflect: (value: string) => void
  locate: Locate
}) {
  const { summary: s, total, tape } = row
  return (
    <section className="card result-card walk-result">
      <div className="result-inner" tabIndex={0}>
        <div className="row result-heading">
          <h2>{total} 日推演复盘</h2>
          <span>{tape.theme}</span>
        </div>
        <div className="walk-position">
          <div className="row between">
            <h3>{s.holding ? '期末持仓' : s.trades.length ? '已离场' : '全程空仓'}</h3>
            <small>{s.trades.length} 次模拟成交</small>
          </div>
          <div className="walk-balances">
            <div>本轮盈亏<Rate value={s.change} /></div>
            <div>买入持有<Rate value={s.market} /></div>
            <div>最大回撤<Rate value={s.drawdown} /></div>
          </div>
          <small>对照为首日开盘买入并持有至期末收盘。{s.holding && '持仓按收盘价估值，未卖出。'}</small>
        </div>
        <p className="walk-review">{walkReview(row)}</p>
        <div className="row between"><h3>逐日回看</h3><small>点击决策日或次日定位 K 线</small></div>
        <Journal decisions={row.decisions} summary={s} locate={locate} />
        <label className="reflection">复盘笔记
          <textarea maxLength={500} value={row.reflection ?? ''} onChange={(e) => reflect(e.target.value)}
            placeholder="哪一次决定最值得重做？" />
        </label>
      </div>
      <button className="primary" onClick={onNext}>{history ? '重新推演' : '下一题'}<ArrowRight /></button>
    </section>
  )
}
