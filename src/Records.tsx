import { useState } from 'react'
import { ArrowRight, ChevronRight, History, Search, Sparkles, Star, Target } from 'lucide-react'
import { providers } from './ai.ts'
import { GrowthReview, type ReviewOptions } from './GrowthReview.tsx'
import { predictionMode, predictionOutcome, predictionStats } from './predictionStats.ts'
import type { Horizon } from './types'
import {
  type Scored,
  boardNames,
  changeClass,
  dirText,
  signed,
  stats,
  horizons,
  statusText,
  tags,
} from './engine.ts'
import './predictionStats.css'

type Action = () => void
function Empty({ start }: { start: Action }) {
  return (
    <div className="empty card">
      <History size={34} />
      <h2>还没有训练记录</h2>
      <p>提交第一次判断，就可以在这里回看依据、走势和复盘。</p>
      <button className="primary" onClick={start}>
        开始训练
        <ArrowRight />
      </button>
    </div>
  )
}

export function HistoryPage({
  active,
  items,
  stars,
  start,
  detail,
  toggle,
}: {
  active: boolean
  items: Scored[]
  stars: string[]
  start: Action
  detail: (e: Scored) => void
  toggle: (id: string) => void
}) {
  const [search, query] = useState('')
  const [filter, show] = useState('all')
  const [horizon, days] = useState('0')
  const [board, setBoard] = useState('all')
  const [dir, pick] = useState('all')
  const [limit, setLimit] = useState(24)
  if (!active) return null
  const rows = items.filter((e) => {
    if (filter === 'star' ? !stars.includes(e.caseId) : filter !== 'all' && filter !== e.outcome) return false
    if (+horizon !== 0 && +horizon !== e.horizon) return false
    if (dir !== 'all' && dir !== e.direction) return false
    const { tape, prediction } = e
    if (board !== 'all' && tape.board !== board) return false
    const haystack = [
      tape.name,
      boardNames[tape.board],
      tape.symbol,
      tape.legacySymbol,
      tape.theme,
      tape.kind === 'index' ? '指数 大盘' : '个股',
      tape.bars[59][0],
      e.day,
      ...e.tags,
      e.note,
      e.reflection,
      e.ai,
      ...(prediction
        ? [
            'AI',
            providers[prediction.provider].title,
            prediction.model,
            predictionMode(prediction),
            prediction.skill?.name,
            ...(prediction.skill?.focus ?? []),
            dirText(prediction.direction),
            statusText[predictionOutcome(e)!],
            prediction.reason,
          ]
        : []),
    ]
      .join(' ')
      .toLowerCase()
    return search
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .every((s) => haystack.includes(s))
  })
  const filters = [
    ['all', '全部'],
    ['win', '正确'],
    ['loss', '错误'],
    ['flat', '持平'],
    ['star', '收藏'],
  ]
  return (
    <>
      <div className="page-title row between">
        <h1>训练记录</h1>
        <span className="muted">共 {items.length} 次判断</span>
      </div>
      {!items.length ? (
        <Empty start={start} />
      ) : (
        <section className="card table-card">
          <div className="row search-row">
            <label className="search">
              <Search size={18} />
              <input
                type="search"
                placeholder="搜索标的、日期、理由、笔记或 Skill"
                aria-label="搜索训练记录"
                value={search}
                onChange={(e) => query(e.target.value)}
              />
            </label>
            <select aria-label="筛选板块" value={board} onChange={(e) => setBoard(e.target.value)}>
              <option value="all">全部板块</option>
              {Object.entries(boardNames).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
            <select aria-label="判断方向" value={dir} onChange={(e) => pick(e.target.value)}>
              <option value="all">全部方向</option>
              <option value="up">看涨</option>
              <option value="down">看跌</option>
            </select>
            <select aria-label="预测周期" value={horizon} onChange={(e) => days(e.target.value)}>
              <option value="0">全部周期</option>
              {horizons.map((n) => (
                <option key={n} value={n}>
                  {n} 日
                </option>
              ))}
            </select>
          </div>
          <div className="row filters">
            {filters.map(([k, label]) => (
              <button key={k} aria-pressed={filter === k} onClick={() => show(k)}>
                {label}
              </button>
            ))}
            <small>{rows.length} 条</small>
          </div>
          <div className="table">
            {rows.map((e, i) =>
              i >= limit ? null : (
                <div key={e.id} className="record">
                  <button
                    className={'icon ' + (stars.includes(e.caseId) ? 'starred' : '')}
                    aria-label={stars.includes(e.caseId) ? '取消收藏' : '收藏'}
                    onClick={() => toggle(e.caseId)}
                  >
                    <Star />
                  </button>
                  <button className="record-info" onClick={() => detail(e)}>
                    <span>
                      <b>{e.tape.name}</b>
                      <small>
                        {e.tape.symbol} · {e.tape.theme}
                      </small>
                    </span>
                    <span>
                      {dirText(e.direction)} · {e.horizon} 日<small>信心 {e.confidence}%</small>
                    </span>
                    <span className="ellipsis">
                      {e.tags.join(' · ') || e.note}
                      <small>{e.note || e.reflection || '查看复盘'}</small>
                    </span>
                    <span>
                      {statusText[e.outcome]}
                      <small className={changeClass(e.change)}>{signed(e.change)}</small>
                    </span>
                    <span className="when">
                      {e.day}
                      <small>
                        {new Date(e.created).toLocaleTimeString('zh-CN', {
                          hour: '2-digit',
                          minute: '2-digit',
                          hour12: false,
                        })}
                      </small>
                    </span>
                    <ChevronRight size={17} />
                    {e.prediction && (
                      <span className="record-prediction">
                        <Sparkles size={14} />
                        AI {dirText(e.prediction.direction)} · {statusText[predictionOutcome(e)!]}
                        <b>{predictionMode(e.prediction)}</b>
                        <span>
                          {e.prediction.skill && e.prediction.skill.name + ' · '}
                          {e.prediction.model}
                        </span>
                      </span>
                    )}
                  </button>
                </div>
              ),
            )}
            {!rows.length && <p className="no-match">没有匹配的记录</p>}
            {rows.length > limit && (
              <button className="secondary more" onClick={() => setLimit(limit + 24)}>
                加载更多
              </button>
            )}
          </div>
        </section>
      )}
    </>
  )
}

function Distribution({ title, entries }: { title: string; entries: [string, Scored[]][] }) {
  return (
    <section className="card distribution">
      <h2>{title}</h2>
      {entries.map(([label, list]) => {
        const s = stats(list)
        return (
          <div className="row measure" key={label}>
            <span>{label}</span>
            <div>
              <i style={{ width: (s.rate || 0) + '%' }} />
            </div>
            <b>{s.label}</b>
            <small>
              {s.wins}/{s.count}
            </small>
          </div>
        )
      })}
    </section>
  )
}

function PredictionTable({ items, firstOnly }: { items: Scored[]; firstOnly: boolean }) {
  const [period, setPeriod] = useState<Horizon>()
  if (!items.some((e) => e.prediction)) return null
  const groups = predictionStats(items, firstOnly, period)
  return (
    <section className="card prediction-table">
      <div className="row between">
        <h2 className="row">
          <Sparkles size={18} />
          AI 同题对比
        </h2>
        <select
          aria-label="AI 预测周期"
          value={period ?? ''}
          onChange={(e) => setPeriod(horizons.find((n) => n === Number(e.target.value)))}
        >
          <option value="">全部周期</option>
          {horizons.map((n) => (
            <option key={n} value={n}>
              {n} 日
            </option>
          ))}
        </select>
      </div>
      {!groups.length ? (
        <p>这个周期还没有 AI 预测记录。</p>
      ) : (
        <>
          <table aria-label="AI 与我的同题正确率">
            <thead>
              <tr>
                <th scope="col">预测方式</th>
                <th scope="col">AI 正确率</th>
                <th scope="col">我的正确率</th>
              </tr>
            </thead>
            <tbody>
              {groups.map(({ key, provider, model, skill, ai, user }) => (
                <tr key={key}>
                  <th scope="row">
                    {skill?.name ?? '原生 AI'}
                    {skill && <span>{predictionMode({ skill })}</span>}
                    <small>
                      {providers[provider].title} · {model}
                    </small>
                  </th>
                  {[ai, user].map((s, i) => (
                    <td key={i}>
                      <b>{s.label}</b>
                      <small>
                        {s.wins}/{s.count}
                      </small>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            {firstOnly ? '每组按题目取首次共同作答。' : '每组统计全部共同作答。'}
            平盘不计入正确率，各组题目可能不同。
            {groups.some((g) => g.skill?.focus) && '旧版只使用匹配的分析重点，与完整 Skill 分开统计。'}
          </p>
        </>
      )}
    </section>
  )
}

export function Growth({
  review,
  items,
  redo,
  start,
  bankSize,
  errors,
  detail,
}: {
  review: ReviewOptions
  detail: (e: Scored) => void
  items: Scored[]
  redo: Action
  start: Action
  bankSize: number
  errors: number
}) {
  const [firstOnly, setFirst] = useState(true)
  const byId = new Map(items.map((e) => [e.caseId, e]))
  const rows = firstOnly ? Array.from(byId.values()).sort((a, b) => b.created - a.created) : items
  const all = stats(rows)
  const recent = stats(rows.slice(0, 20))
  const prior = stats(rows.slice(20, 40))
  const sure = rows.filter((e) => e.confidence >= 85 && e.outcome !== 'flat')
  const ideal = sure.length ? Math.round(sure.reduce((a, e) => a + e.confidence, 0) / sure.length) : 0
  const seen = Array.from(new Set(items.map((e) => e.tape.theme)))
  const categories = seen
    .map((k) => ({ k, ...stats(rows.filter((e) => e.tape.theme === k)) }))
    .filter((s) => s.count >= 5)
    .sort((a, b) => a.rate! - b.rate!)
  const diff = recent.count && prior.count ? recent.rate! - prior.rate! : null
  return (
    <>
      <div className="page-title row between">
        <h1>成长分析</h1>
        {items.length > 0 && (
          <div className="filters row">
            <button aria-pressed={firstOnly} onClick={() => setFirst(true)}>
              只看首答
            </button>
            <button aria-pressed={!firstOnly} onClick={() => setFirst(false)}>
              全部判断
            </button>
          </div>
        )}
      </div>
      {!!items.length && (
        <div className="stat-grid">
          {[
            ['已练题目', byId.size, '题库共 ' + bankSize + ' 题'],
            ['判断正确率', all.label, '答对 ' + all.wins + ' / ' + all.count + ' 题'],
            [
              '最近 20 次',
              recent.label,
              diff === null
                ? '已记录 ' + Math.min(20, rows.length) + ' 次'
                : '较前一组 ' + (diff > 0 ? '+' : '') + diff + ' 个百分点',
            ],
            ['待巩固错题', errors, '原周期答对后移出'],
          ].map(([k, v, tip]) => (
            <section className="card stat" key={k}>
              <span>{k}</span>
              <strong>{v}</strong>
              <small>{tip}</small>
            </section>
          ))}
        </div>
      )}
      <GrowthReview {...review} firstOnly={firstOnly} input={{ mode: 'predict', rows }} />
      {!items.length ? <Empty start={start} /> : (
        <>
          <PredictionTable items={items} firstOnly={firstOnly} />
          <div className="card advice row">
            <Target />
            <div>
              <h3>下一步练什么</h3>
              <p>
                {categories.length
                  ? '已练至少 5 次的形态中，' +
                    categories[0].k +
                    '正确率为 ' +
                    categories[0].label +
                    '。建议对照该形态的原始理由与后续走势。'
                  : '同一形态练满 5 次后，会提示最需要巩固的形态。先试着为每次判断写下一条反证。'}
              </p>
              <p>
                {sure.length >= 5
                  ? '高信心判断共 ' +
                    sure.length +
                    ' 次，平均信心 ' +
                    ideal +
                    '%，实际正确率 ' +
                    stats(sure).label +
                    '。' +
                    (ideal > stats(sure).rate! + 10
                      ? '下次给出高信心前，检查是否忽略了相反信号。'
                      : '继续观察信心与正确率之间的差距。')
                  : '信心达到 85% 的有效判断满 5 次后，可对照信心与实际正确率。'}
              </p>
            </div>
            <button className="primary" onClick={errors ? redo : start}>
              {errors ? '错题重练' : '继续训练'}
              <ArrowRight size={17} />
            </button>
          </div>
          <section className="card recent">
            <div className="row between">
              <h2>最近的判断</h2>
              <small>从左到右由早到晚 · 点击回看</small>
            </div>
            <div className="trail">
              {rows
                .slice(0, 20)
                .reverse()
                .map((e) => (
                  <button
                    key={e.id}
                    onClick={() => detail(e)}
                    className={e.outcome}
                    title={[e.day, e.tape.name, dirText(e.direction), signed(e.change)].join(' · ')}
                    aria-label={e.tape.name + ' ' + statusText[e.outcome]}
                  >
                    {e.outcome === 'win' ? '✓' : e.outcome === 'flat' ? '–' : '×'}
                  </button>
                ))}
            </div>
          </section>
          <div className="dist-grid">
            <Distribution
              title="各类盘面正确率"
              entries={['缩量回踩', '放量突破', '冲高回落', '放量下破', '超跌反弹', '箱体震荡'].map((k) => [
                k,
                rows.filter((e) => e.tape.theme === k),
              ])}
            />
            <Distribution
              title="判断依据正确率"
              entries={tags.map((k) => [k, rows.filter((e) => e.tags.includes(k))])}
            />
            <Distribution
              title="各板块正确率"
              entries={Object.entries(boardNames).map(([k, label]) => [
                label,
                rows.filter((e) => e.tape.board === k),
              ])}
            />
            <Distribution
              title="判断方向正确率"
              entries={[
                ['看涨', rows.filter((e) => e.direction === 'up')],
                ['看跌', rows.filter((e) => e.direction === 'down')],
              ]}
            />
            <Distribution
              title="预测周期正确率"
              entries={horizons.map((n) => [n + ' 个交易日', rows.filter((e) => e.horizon === n)])}
            />
            <Distribution
              title="信心与正确率"
              entries={[
                [50, 65],
                [70, 80],
                [85, 100],
              ].map(([a, b]) => [
                a + '–' + b + '%',
                rows.filter((e) => e.confidence >= a && e.confidence <= b),
              ])}
            />
          </div>
          <p className="page-note">
            比例均为答对次数 / 非平盘次数。多项依据分别计数。练习样本经过筛选，表现仅供自测。
          </p>
        </>
      )}
    </>
  )
}
