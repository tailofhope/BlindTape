import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, History, LoaderCircle, Sparkles, Table2 } from 'lucide-react'
import { providers, requestGrowthReview, type Connection } from './ai.ts'
import { growthSample, hasAccountDecision, type GrowthInput, type GrowthScope } from './growthData.ts'
import { loadReports, saveReport, type GrowthReport } from './growthReports.ts'
import { filterText, periodText, ReportBody, ReportTitle } from './GrowthReport.tsx'
import { Modal } from './ui.tsx'
import './growthReview.css'

export type ReviewOptions = { today: string; ai: Connection | null; settings: () => void }

function ReportHistory({ reports, close }: { reports: GrowthReport[]; close: () => void }) {
  const [selected, select] = useState<GrowthReport>()
  const mode = reports[0]?.summary.mode === 'walk' ? '逐日推演' : '方向预测'
  return (
    <Modal key={selected?.id} className="report-history" label={mode + ' · 历史报告'} onClose={close}>
      {selected ? (
        <>
          <button className="plain" onClick={() => select(undefined)}><ArrowLeft size={16} />返回列表</button>
          <ReportBody report={selected} />
        </>
      ) : (
        <div className="report-list">
          {reports.map((report) => (
            <button className="report-item" key={report.id} onClick={() => select(report)}>
              {report.ai ? <Sparkles size={18} /> : <Table2 size={18} />}
              <ReportTitle report={report} />
              <ChevronRight size={17} />
            </button>
          ))}
        </div>
      )}
    </Modal>
  )
}

export function GrowthReview({ input, firstOnly, today, ai, settings }: ReviewOptions & {
  input: GrowthInput
  firstOnly: boolean
}) {
  const [week, setWeek] = useState(true)
  const [count, setCount] = useState('20')
  const [archive, setArchive] = useState(() => loadReports(input.mode))
  const [history, showHistory] = useState(false)
  const [unsaved, setUnsaved] = useState<GrowthReport>()
  const [error, warn] = useState('')
  const [loading, setLoading] = useState(false)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])

  const scope: GrowthScope = week ? { kind: 'week' } : { kind: 'last', count: Number(count) }
  const invalid = !week && (!/^\d+$/.test(count) || !Number.isSafeInteger(+count) || +count < 1)
  const sample = invalid ? undefined : growthSample(input, firstOnly, scope, today)
  const observationOnly = input.mode === 'walk' ? input.rows.filter((row) => !hasAccountDecision(row)).length : 0
  const latest = unsaved ?? archive.reports[0]
  const persist = (report: GrowthReport) => {
    try {
      setArchive(saveReport(report))
      setUnsaved(undefined)
      warn('')
    } catch (e) {
      setUnsaved(report)
      warn(e instanceof Error ? e.message : '报告保存失败。')
    }
  }
  const cancel = () => {
    pending.current?.abort()
    pending.current = null
    setLoading(false)
  }
  const generate = async (model?: Connection) => {
    if (!sample || pending.current) return
    const report: GrowthReport = { ...sample, scope, id: crypto.randomUUID(), created: Date.now() }
    if (!model) return persist(report)
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    warn('')
    try {
      const text = await requestGrowthReview(model, sample.summary, controller.signal)
      if (controller.signal.aborted) return
      persist({ ...report, ai: { provider: model.provider, model: model.model, text } })
    } catch (e) {
      if (!controller.signal.aborted) warn(e instanceof Error ? e.message : '复盘失败，请重试。')
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setLoading(false)
      }
    }
  }

  return (
    <section className="growth-review card" aria-label="AI 复盘">
      <div className="row between">
        <h2 className="row"><Sparkles size={18} />AI 复盘</h2>
        <button className="plain" aria-label="历史报告" disabled={!archive.reports.length} onClick={() => showHistory(true)}>
          <History size={16} />历史报告{archive.reports.length > 0 && ' (' + archive.reports.length + ')'}
        </button>
      </div>
      <div className="review-tools">
        <div className="filters row" role="group" aria-label="复盘范围">
          <button aria-pressed={week} onClick={() => setWeek(true)}>最近一周</button>
          <button aria-pressed={!week} onClick={() => setWeek(false)}>最近 N 题</button>
          {!week && (
            <label className="row">
              <input type="number" min="1" step="1" inputMode="numeric" aria-label="复盘题数"
                aria-invalid={invalid} value={count} onChange={(e) => setCount(e.target.value)} />
              题
            </label>
          )}
        </div>
        <span className="review-sample" aria-live="polite">
          {invalid ? '请输入正整数。' : sample ? (
            <>
              {periodText(sample.start, sample.end)} · {filterText(sample.summary)} · <b>计入 {sample.summary.current.题数} 题</b>
              {sample.summary.previous && ' · 上期 ' + sample.summary.previous.题数 + ' 题'}
            </>
          ) : !input.rows.length ? '完成训练后即可复盘。' :
            observationOnly === input.rows.length ? '暂无含账户决策的推演。' :
            week ? '最近一周没有符合条件的记录，可切换到最近 N 题。' : '暂无符合条件的训练记录。'}
        </span>
        <div className="review-actions row">
          <button className="secondary" disabled={!sample || loading} onClick={() => generate()}>
            <Table2 size={16} />保存报表
          </button>
          {ai ? (
            <button className="primary" data-blind-growth="" disabled={!sample || loading} onClick={() => generate(ai)}>
              生成复盘报告
            </button>
          ) : (
            <button className="primary" onClick={settings}>连接 AI</button>
          )}
        </div>
      </div>
      <p className="review-hint">
        {observationOnly > 0 && '仅做开盘观察的轮次不计入账户报表。'}
        {ai ? '生成报告时，仅向' + (ai.provider === 'local' ? '本机模型' : ' ' + providers[ai.provider].title + ' ') +
          '提供匿名汇总。' : '连接 AI 可生成复盘报告，也可以离线保存报表。'}
        报告和报表仅保存在本机。
      </p>
      {(error || archive.error) && (
        <p className="red" role="alert">
          {error || archive.error}
          {unsaved && <button className="plain" onClick={() => persist(unsaved)}>重试保存</button>}
        </p>
      )}
      {latest && (
        <div className="report-latest">
          <h3 role="status">{unsaved ? '尚未保存，离开本页后将丢失' : '最新报告'}</h3>
          <ReportBody report={latest} key={latest.id} />
        </div>
      )}
      {history && <ReportHistory reports={archive.reports} close={() => showHistory(false)} />}
      {loading && (
        <Modal label="正在生成复盘报告" onClose={cancel}>
          <p className="row" role="status"><LoaderCircle className="spin" size={18} />正在分析本期表现和下一步练习重点…</p>
          <button className="secondary" onClick={cancel}>取消生成</button>
        </Modal>
      )}
    </section>
  )
}
