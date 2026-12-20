import { FeedbackRow, FeedbackSummary } from './FeedbackPanel.tsx'
import { useState } from 'react'
import { ArrowRight, ChevronRight, Eye, LogIn, LogOut, Pause, ShieldMinus, Target, TrendingDown } from 'lucide-react'
import { closingTick, minuteTime, replayInterval, visibleMinutes } from './intraday.ts'
import { replayPriceUnit } from './liveQuote.ts'
import { money, startingCash } from './lots.ts'
import { LiveChart } from './LiveChart.tsx'
import { N, changeClass, signed } from './engine.ts'
import type { Tape } from './types'
import {
  actions, actionText, bearishResult, dayLabel, expectationStats, feedbackLabels, isFeedback,
  openingFeedback, orderFrom, orderLabel, planLevels, reading, responseLabel, walkLengths, walkReview,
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

function Profit({ value }: { value: number }) {
  return <b className={'walk-profit ' + changeClass(value)}>{money(value)}</b>
}

function AccountSummary({ summary, final = false }: { summary: WalkSummary; final?: boolean }) {
  const { account, trades, change, drawdown } = summary
  if (!account) return null
  const { lots, average, profit, realized, unrealized, adjustment } = account
  return (
    <div className="walk-account">
      <div className="row between">
        <h3>{lots ? (final ? '期末持仓 ' : '持仓 ') + lots + ' 手 · ' + account.exposure.toFixed(2) + '%' : final && trades.length ? '已离场' : '空仓'}</h3>
        <small>{lots ? '成本 ' + average.toFixed(2) + ' 元/股' : '模拟账户'}</small>
      </div>
      <div className="row between walk-total">
        <span>本轮盈亏</span>
        <span><Profit value={profit} /> <Rate value={change} /></span>
      </div>
      <div className="walk-components">
        <div>已实现<Profit value={realized} /></div>
        <div>持仓浮动<Profit value={unrealized} /></div>
      </div>
      <div className="row between walk-account-meta">
        {final ? <span>{trades.length} 次模拟成交</span> :
          <span>可用 {account.cash.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 元</span>}
        <span>最大回撤 <Rate value={drawdown} /></span>
      </div>
      {final && <small>
        首日开盘至期末收盘 <Rate value={summary.market} />。{lots > 0 && '期末持仓按收盘价估值。'}
        {adjustment !== 0 && <>已计入复权补差 <Profit value={adjustment} />。</>}
      </small>}
    </div>
  )
}

function planText(d: Decision) {
  return [d.stop && '止损 −' + d.stop + '%', d.take && '止盈 +' + d.take + '%'].filter(Boolean).join('　')
}

function execution(s: WalkSummary['steps'][number]) {
  if (s.blocked) return '未模拟成交，仓位不变'
  if (!s.trade) return s.floating === undefined ? '空仓观望' : '继续持有'
  const { price, change } = s.trade
  return change === undefined ? '开盘买入 ' + price.toFixed(2) : '开盘卖出 ' + price.toFixed(2) + ' · 卖出部分 ' + signed(change)
}

const points = (value: number) => (value > 0 ? '+' : '') + value.toFixed(2) + ' 个百分点'

function ExpectationSummary({ rows }: { rows: WalkRow[] }) {
  const stats = expectationStats(rows)
  if (!stats) return null
  const fraction = (part: typeof stats.kept) => part.count ? part.matches + ' / ' + part.count : '—'
  return (
    <div className="expectation-summary">
      <div className="row between">
        <h3>旧版开盘记录</h3><small>{stats.count} 次 · 调整意向 {stats.changed} 次</small>
      </div>
      <p>平均绝对偏差 <b>{stats.absoluteError.toFixed(2)}</b> 个百分点，{stats.within} 次在 ±0.5 内。</p>
      <div className="row between">
        <span>沿用后看对 <b>{fraction(stats.kept)}</b></span>
        <span>调整后看对 <b>{fraction(stats.revised)}</b></span>
      </div>
      <small>按开盘后意向核对收盘相对开盘的方向。买入或加仓看涨，减仓或回避看跌，观察与平盘不计。意向不产生交易。</small>
    </div>
  )
}

function OpeningReview({ decision, step, held }: {
  decision: Decision; step: WalkSummary['steps'][number]; held: boolean
}) {
  const check = openingFeedback(decision, step)
  if (!check || !decision.forecast) return null
  const { expected, response, reason } = decision.forecast
  return (
    <div className="opening-review">
      <small>预期开盘 {signed(expected)} · 实际 {signed(step.gap)}</small>
      <small>{check.label}（{points(check.error)}）</small>
      <small>{check.changed ? '调整' : '沿用'}意向 · {responseLabel(response, held)} · 开至收 <Rate value={step.intraday} />
        {check.matched !== null && <em>{check.matched ? '方向一致' : '方向相反'}</em>}
      </small>
      {reason && <p>{reason}</p>}
    </div>
  )
}

type Locate = (day: number) => void
function Journal({ tape, decisions, summary, locate, bearishFrom }: Pick<WalkRow, 'tape' | 'decisions' | 'summary' | 'bearishFrom'> & { locate?: Locate }) {
  const [expanded, setExpanded] = useState<number[]>([])
  return (
    <ol className={'walk-journal' + (isFeedback({ decisions }) ? ' feedback-journal' : '')}>
      {decisions.map((d, i) => {
        const step = summary.steps[i]
        const skipped = bearishFrom !== undefined && i >= bearishFrom
        if (d.fills || skipped) {
          const bar = tape.bars[N + i]
          const trades = summary.trades.filter(t => t.day === i + 1)
          const label = trades.length ? trades.length + ' 笔交易' : actionText[d.action]
          return <li key={i} className={'live-journal' + (skipped && d.fills ? ' skipped' : '')}>
            <div className="row between">
              <button disabled={!locate} onClick={() => locate?.(i + 1)}><strong>第 {i + 1} 天{!skipped && ' · ' + label}</strong></button>
              {skipped ? <small>当日涨跌 <Rate value={step.move} /></small> :
                <small>本轮累计 {step.profit !== undefined && <Profit value={step.profit} />} <Rate value={step.change} /></small>}
            </div>
            {!skipped && d.note && <p>日 K 判断 · {d.note}</p>}
            {trades.map((t, j) => {
              const buy = t.action === 'buy'
              const result = buy ? (bar[4] / tape.bars[0][4] * 100 / t.price - 1) * 100 : t.change
              return <div key={j} className={'row between' + (t.lots !== undefined ? ' walk-lot-trade' : '')}>
                <span>{minuteTime(t.tick!, t.interval)}　{buy ? '买入' : '卖出'}{t.lots !== undefined && ' ' + t.lots + ' 手'}
                  {t.yuan !== undefined && <small>模拟成交价 {t.yuan.toFixed(2)} 元/股</small>}
                </span>
                <span>{buy ? '买至收盘' : '卖出盈亏'} {result !== undefined && <Rate value={result} />}
                  {t.profit !== undefined && <Profit value={t.profit} />}
                </span>
              </div>
            })}
            {d.fills && <details onToggle={e => {
              const open = e.currentTarget.open
              setExpanded(days => open ? [...days, i] : days.filter(day => day !== i))
            }}><summary>回看分时</summary>
              {expanded.includes(i) && <LiveChart interval={d.interval}
                {...visibleMinutes(tape.symbol, bar[0], bar[1], closingTick(d.interval), d.interval)}
                previous={tape.bars[N + i - 1][4]} trades={d.fills.map((f, j) => ({ ...f, yuan: trades[j]?.yuan }))} />}
            </details>}
          </li>
        }
        if (d.feedback && locate) return <FeedbackRow key={i} tape={tape} i={i} feedback={d.feedback} note={d.note} step={step} locate={locate} />
        const held = summary.steps[i - 1]?.floating !== undefined
        return (
          <li key={i}>
            <div className="row between">
              <button disabled={!locate} aria-label={'定位决策日 ' + dayLabel(i)} onClick={() => locate?.(i)}>
                <strong>{dayLabel(i)}　{d.feedback ? feedbackLabels[d.feedback.choice] : orderLabel(d, held)}</strong>
              </button>
              <button disabled={!locate} aria-label={'定位执行日 ' + dayLabel(i + 1)} onClick={() => locate?.(i + 1)}>
                <small>{dayLabel(i + 1)}　<Rate value={step.move} />　量比 {step.volume?.toFixed(2) ?? '—'}</small>
              </button>
            </div>
            {d.note && <p>{d.note}</p>}
            {d.feedback?.reason && <p>{d.feedback.reason}</p>}
            {d.action === 'buy' && planText(d) && <small>{planText(d)}</small>}
            <OpeningReview decision={d} step={step} held={held} />
            <small>
              {execution(step)}
              {step.floating !== undefined && <> · 仓位 {step.exposure.toFixed(1)}% · 浮动 <Rate value={step.floating} /></>}
              {step.signal && <em>已达{actionText[step.signal]}线</em>}
            </small>
            {(d.action === 'watch' || d.action === 'buy') && !d.forecast && (
              <small>次日开盘 <Rate value={step.gap} /> · 开至收 <Rate value={step.intraday} />
                {d.action === 'watch' && step.buyBlocked && <em>模拟买入受限</em>}
              </small>
            )}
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
  onBearish: () => void
  locate?: Locate
}

function DaySummary({ draft, summary, tape, edit, locate, dailyOnly }: PanelProps & { dailyOnly?: boolean }) {
  const { decisions, total } = draft
  const day = decisions.length
  const last = summary.steps.at(-1)
  const prior = decisions.at(-1)
  const feedback = prior?.feedback
  const lastFill = prior?.fills?.at(-1)
  const entry = summary.entry
  const unit = !dailyOnly && entry && !summary.account ? replayPriceUnit(tape, day) : undefined
  const { move, volume } = reading(tape, day)
  const levels = planLevels(summary, decisions)
  const [reviewing, review] = useState(false)
  return (
    <>
      <div>
        <div className="row between">
          <h2>{day ? '第 ' + day + ' 天收盘' : '起始日收盘'}</h2>
          {day ? <small>已推演 {day} / {total} 日</small> : (
            <div className="walk-length" role="group" aria-label="推演天数">
              {walkLengths.map((n) => (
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
      {dailyOnly && <small className="daily-only">本轮沿用旧版日 K 推演，按次日开盘价模拟执行。</small>}
      <div className="walk-position" aria-live="polite">
        {summary.account ? <AccountSummary summary={summary} /> : <>
          <div className="row between">
            <h3>{entry ? '仓位 ' + last!.exposure.toFixed(1) + '%' : '空仓'}</h3>
            {entry && <small>成本 {(entry.price * (unit ?? 1)).toFixed(2)}{unit != null && ' 元'} · 已持有 {day - entry.day + 1} 日</small>}
            {!entry && <small>{!dailyOnly && !summary.trades.length ? '模拟本金 ' + startingCash / 1e4 + ' 万元' : '模拟账户'}</small>}
          </div>
          <div className="walk-balances">
            <div>本轮盈亏<Rate value={summary.change} /></div>
            <div>持仓浮动{last?.floating !== undefined ? <Rate value={last.floating} /> : <b>—</b>}</div>
            <div>最大回撤<Rate value={summary.drawdown} /></div>
          </div>
        </>}
        {(levels?.stop || levels?.take) && <small className="walk-plan">
          {levels.stop && <span>止损 {levels.stop.toFixed(2)}（−{decisions[entry!.day - 1].stop}%）</span>}
          {levels.take && <span>止盈 {levels.take.toFixed(2)}（+{decisions[entry!.day - 1].take}%）</span>}
        </small>}
        {last?.signal && <strong className="walk-alert">收盘已达{actionText[last.signal]}线，是否按计划卖出？</strong>}
        {last && <details className="walk-log" onToggle={e => review(e.currentTarget.open)}>
          <summary className={feedback && 'feedback-last'}>
            <ChevronRight size={14} />
            {feedback ? <>开盘选了{feedbackLabels[feedback.choice]} · 开盘到收盘 <Rate value={last.intraday} /></> :
              lastFill ? '上次 · ' + minuteTime(lastFill.tick, prior?.interval) + (lastFill.action === 'buy' ? ' 买入' : ' 卖出') +
                (lastFill.lots !== undefined ? ' ' + lastFill.lots + ' 手' : '') :
              '上次 · ' + execution(last)}
            <span>回看</span>
          </summary>
          {reviewing && <Journal tape={tape} decisions={decisions} summary={summary} locate={locate} />}
        </details>}
      </div>
    </>
  )
}

function DecisionNote({ draft, edit, hint }: Pick<PanelProps, 'draft' | 'edit'> & { hint: string }) {
  return (
    <label className="walk-note">
      <span>决策依据 <small>选填</small></span>
      <textarea aria-label="决策依据" maxLength={200} value={draft.note} onChange={(e) => edit({ note: e.target.value })}
        placeholder={hint} />
    </label>
  )
}

function BearishAction({ draft, summary, onBearish }: PanelProps) {
  if (summary.holding || draft.action) return null
  const remaining = draft.total - draft.decisions.length
  return (
    <button className="walk-bearish" onClick={onBearish}>
      <TrendingDown size={18} />看空
      <span>跳过 {remaining} 日，直接验证</span><ChevronRight size={15} />
    </button>
  )
}

export function DayPlan(props: PanelProps) {
  const { draft, edit, summary, advance } = props
  const interval = replayInterval(props.tape.symbol, props.tape.bars[N + draft.decisions.length][0])
  const skip = summary.holding ? '持有一天' : '观望一天'
  return (
    <section className="card walk-panel day-plan" aria-label="日 K 判断">
      <div className="walk-body">
        <DaySummary {...props} />
        <div className="day-question">
          <h3>明天值得盯盘吗？</h3>
          <p>进入分时后，按 {interval} 分钟走势决定是否{summary.holding ? summary.account ? '加仓或卖出' : '卖出' : '买入'}。选择「{skip}」直接看次日收盘。</p>
          <BearishAction {...props} />
        </div>
        <DecisionNote draft={draft} edit={edit}
          hint={summary.holding ? summary.account ? '什么变化会让你加仓或卖出？' : '什么变化会让你考虑离场？' : '看到了哪些机会或风险？'} />
      </div>
      <div className="walk-submit day-actions">
        <button className="secondary" onClick={advance}>{skip}</button>
        <button className="primary" onClick={() => edit({ live: { tick: 0, fills: [], interval } })}>
          进入次日分时 <ArrowRight size={18} />
        </button>
      </div>
    </section>
  )
}

export function WalkPanel(props: PanelProps) {
  const { draft, summary, edit, advance } = props
  const { decisions, action, total } = draft
  const day = decisions.length
  const last = summary.steps.at(-1)
  const entry = summary.entry
  const order = orderFrom(draft, summary)
  const ending = day + 1 === total
  const editingPlan = action === 'buy' && !entry
  return (
    <section className={'card walk-panel' + (last?.signal || editingPlan ? ' with-plan' : '')} aria-label="逐日决策">
      <div className="walk-body">
        <DaySummary {...props} dailyOnly />
        <div>
          <div className="row between">
            <h3>明天怎么做？</h3>
            {action ? (
              <button className="clear-action" onClick={() => edit({ action: undefined, size: undefined })}>取消选择</button>
            ) : (
              <button className="see-open" onClick={() => edit({ observing: true, reference: 'close', stop: '', take: '' })}>
                查看次日开盘 <ChevronRight size={15} />
              </button>
            )}
          </div>
          <div className="walk-actions">
            {actions(last?.floating, summary.canAdd).map((k) => {
              const Icon = icons[k]
              return (
                <button key={k} aria-pressed={action === k} onClick={() => edit({ action: k, size: action === k ? draft.size : undefined })}>
                  <Icon size={19} />{k === 'buy' && entry ? '加仓' : actionText[k]}
                </button>
              )
            })}
          </div>
          <BearishAction {...props} />
          {editingPlan && (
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
              {!order && <small role="alert" className="red">请填正数，最多两位小数，止损幅度需小于 100%。</small>}
            </div>
          )}
        </div>
        <DecisionNote draft={draft} edit={edit} hint={action ? hints[action] : '例如，关注前高附近的承接'} />
      </div>
      <div className="walk-submit">
        <small>{!action ? '查看开盘后仅记录意向，当天不交易' : action === 'buy' && entry ? '次日开盘模拟加仓，按新均价重算退出线' :
          ending ? '次日开盘模拟执行，期末持仓按收盘价估值' : '次日开盘模拟执行，揭晓后不能修改'}</small>
        <button className="primary" disabled={!order} onClick={advance}>
          {(order ? orderLabel(order, summary.holding) + ' · ' : '') + (ending ? '揭晓并复盘' : '查看第 ' + (day + 1) + ' 天收盘')}
          <ArrowRight size={18} />
        </button>
      </div>
    </section>
  )
}

function BearishSummary({ row, locate }: { row: WalkRow; locate: Locate }) {
  const result = bearishResult(row)
  if (!result) return null
  const { from, start, end, change, verdict } = result
  const { tape, total, decisions } = row
  const unit = decisions[from].fills ? replayPriceUnit(tape, total) : undefined
  const price = (value: number) => (value / tape.bars[0][4] * 100 * (unit ?? 1)).toFixed(2)
  return (
    <div className="walk-position bearish-result">
      <div className="row between">
        <h3>{verdict}</h3>
        <small>{row.summary.trades.length ? '已离场' : '全程空仓'} · 跳过 {total - from} 日</small>
      </div>
      <div className="walk-balances">
        <div><button onClick={() => locate(from)}>{dayLabel(from)} 收盘</button><b>{price(start)}</b></div>
        <div><button onClick={() => locate(total)}>{dayLabel(total)} 收盘</button><b>{price(end)}</b></div>
        <div>区间涨跌<Rate value={change} /></div>
      </div>
      {decisions[from].note && <p>看空依据 · {decisions[from].note}</p>}
    </div>
  )
}

export function WalkResult({ row, history, pending, onNext, reflect, locate }: {
  row: WalkRow
  history: boolean
  pending: boolean
  onNext: () => void
  reflect: (value: string) => void
  locate: Locate
}) {
  const { summary: s, total, tape, bearishFrom } = row
  const observationsOnly = row.decisions.every(d => d.feedback)
  return (
    <section className="card result-card walk-result">
      <div className="result-inner" tabIndex={0}>
        <div className="row result-heading">
          <h2>{total} 日推演复盘</h2>
          <span>{tape.theme}</span>
        </div>
        {bearishFrom !== undefined && <BearishSummary row={row} locate={locate} />}
        {observationsOnly ? <FeedbackSummary decisions={row.decisions} /> : (bearishFrom === undefined || s.trades.length > 0) && <>
          <div className="walk-position">
            {s.account ? <AccountSummary summary={s} final /> : <>
              <div className="row between">
                <h3>{s.holding ? '期末持仓' : s.trades.length ? '已离场' : '全程空仓'}</h3>
                <small>{s.trades.length} 次模拟成交</small>
              </div>
              <div className="walk-balances">
                <div>本轮盈亏<Rate value={s.change} /></div>
                <div>{s.steps[0].buyBlocked ? '价格对照' : '买入持有'}<Rate value={s.market} /></div>
                <div>最大回撤<Rate value={s.drawdown} /></div>
              </div>
              <small>对照为首日开盘至期末收盘的价格变化。{s.steps[0].buyBlocked && '首日模拟买入受限。'}{s.holding && '期末持仓按收盘价估值。'}</small>
            </>}
          </div>
          <ExpectationSummary rows={[row]} />
          {bearishFrom === undefined && <p className="walk-review">{walkReview(row)}</p>}
        </>}
        <div className="row between feedback-title"><h3>逐日回看</h3><small>点击日期定位 K 线</small></div>
        <Journal tape={tape} decisions={row.decisions} summary={s} bearishFrom={bearishFrom} locate={locate} />
        <label className="reflection">复盘笔记
          <textarea maxLength={500} value={row.reflection ?? ''} onChange={(e) => reflect(e.target.value)}
            placeholder="哪一次决定最值得重做？" />
        </label>
      </div>
      <button className="primary" onClick={onNext}>{history ? '重新推演' : pending ? '继续未完成的推演' : '下一题'}<ArrowRight /></button>
    </section>
  )
}
