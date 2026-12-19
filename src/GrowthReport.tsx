import type { ReactNode } from 'react'
import { ChevronDown, Sparkles } from 'lucide-react'
import { providers } from './ai.ts'
import { dayId } from './engine.ts'
import { predictGroups, type GrowthSummary, type Metrics } from './growthData.ts'
import type { GrowthReport } from './growthReports.ts'

export const periodText = (start: string, end: string) =>
  start === end ? start : start + ' 至 ' + (start.slice(0, 4) === end.slice(0, 4) ? end.slice(5) : end)

export const filterText = ({ firstOnly, mode }: Pick<GrowthSummary, 'firstOnly' | 'mode'>) =>
  firstOnly ? '只看首答' : mode === 'predict' ? '全部判断' : '全部推演'

export function ReportTitle({ report }: { report: GrowthReport }) {
  const { scope, start, end, created, summary, ai } = report
  const time = new Date(created)
  return (
    <span className="report-title">
      <strong>
        {scope.kind === 'week' ? '最近一周' : '最近 ' + scope.count + ' 题'} · {periodText(start, end)}
      </strong>
      <small>
        {filterText(summary)} · 计入 {summary.current.题数} 题 · {ai ? providers[ai.provider].title + ' / ' + ai.model : '本地报表'}
      </small>
      <small>{dayId(time)} {time.toLocaleTimeString('zh-CN', { hour12: false })} 生成</small>
    </span>
  )
}

type Measure = [string, (m: Metrics) => ReactNode]
function ratio(n: number, total: number) {
  if (!total) return '—'
  const percent = Math.round(n * 100 / total) + '%'
  return (
    <span className="report-ratio">
      {percent} <small>({n}/{total})</small>
      <i aria-hidden="true"><span style={{ width: percent }} /></i>
    </span>
  )
}
const predictions: Measure[] = [
  ['完成题数', (m) => m.题数],
  ['判断正确率', (m) => ratio(m.答对, m.题数 - m.平盘)],
  ['错判 / 平盘', (m) => (m.题数 - m.答对 - m.平盘) + ' / ' + m.平盘],
  ['平均信心', (m) => m.题数 > m.平盘 ? m.平均信心 + '%' : '—'],
  ['高信心正确率', (m) => ratio(m.高信心答对, m.高信心有效)],
]
const walks: Measure[] = [
  ['完成轮数', (m) => m.题数],
  ['有买入 / 全程空仓', (m) => m.有买入 + ' / ' + (m.题数 - m.有买入)],
  ['期末持仓', (m) => m.期末持仓],
  ['模拟盈利 / 亏损', (m) => m.盈利轮次 + ' / ' + m.亏损轮次],
  ['止损触线后离场', (m) => ratio(m.止损触线离场, m.止损触线持有 + m.止损触线离场)],
  ['止盈触线后离场', (m) => ratio(m.止盈触线离场, m.止盈触线持有 + m.止盈触线离场)],
]
const decisions: Measure[] = [
  ['主动卖出', (m) => m.主动卖出],
  ['止损 / 止盈', (m) => m.止损 + ' / ' + m.止盈],
  ['买入未成交', (m) => m.买入未成交],
  ['离场未成交', (m) => m.离场未成交],
  ['止损触线离场未成交', (m) => m.止损触线未成交],
  ['止盈触线离场未成交', (m) => m.止盈触线未成交],
]

function ReportTable({ summary, label, rows }: { summary: GrowthSummary; label: string; rows: Measure[] }) {
  const { current, previous } = summary
  return (
    <table aria-label={label}>
      <thead><tr><th scope="col">{label}</th><th scope="col">本期</th><th scope="col">上期</th></tr></thead>
      <tbody>
        {rows.map(([name, value]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            <td>{value(current)}</td>
            <td>{previous ? value(previous) : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Commentary({ text }: { text: string }) {
  return (
    <div className="report-commentary">
      <h3 className="row"><Sparkles size={16} />AI 解读</h3>
      {text.split(/\n+/).map((line, i) => {
        const heading = line.match(/^(本期表现|容易忽略的信号|下次练习)[：:\s]*/u)
        return heading
          ? <p key={i}><b>{heading[1]}</b>{line.slice(heading[0].length)}</p>
          : <p key={i}>{line}</p>
      })}
    </div>
  )
}

export function ReportBody({ report }: { report: GrowthReport }) {
  const { summary, scope, ai } = report
  const { current, previous, mode } = summary
  const predict = mode === 'predict'
  const more: Measure[] = predict ? predictGroups
    .filter((name) => current[name + '有效'] || previous?.[name + '有效'])
    .map((name) => [name, (m) => ratio(m[name + '答对'], m[name + '有效'])]) : decisions
  const detail = predict ? '分组正确率' : '操作次数'
  return (
    <article className="report-body">
      <ReportTitle report={report} />
      <div className={ai ? 'report-grid' : ''}>
        <div>
          <ReportTable summary={summary} label="训练报表" rows={predict ? predictions : walks} />
          <small className="report-note">
            {!previous ? '暂无上期样本。' : scope.kind === 'week' ? '上期为此前 7 天。' : '上期为此前 ' + previous.题数 + ' 题。'}
            {predict ? '正确率和信心均排除平盘，高信心指至少 85%。' : '按轮统计模拟盈亏。触线后选择离场包含未成交的尝试。'}
          </small>
          {!!more.length && (
            <details>
              <summary>{detail}<ChevronDown size={15} /></summary>
              <ReportTable summary={summary} label={detail} rows={more} />
              {predict && <small className="report-note">同一题可以有多项依据，各组分别统计。</small>}
            </details>
          )}
        </div>
        {ai && <Commentary text={ai.text} />}
      </div>
    </article>
  )
}
