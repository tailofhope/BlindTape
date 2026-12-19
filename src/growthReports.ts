import { validRange } from './engine.ts'
import { validGrowthMetrics, type GrowthScope, type GrowthSummary } from './growthData.ts'
import type { Provider } from './types'

type Mode = GrowthSummary['mode']
export type GrowthReport = {
  id: string
  created: number
  scope: GrowthScope
  start: string
  end: string
  summary: GrowthSummary
  ai?: { provider: Provider; model: string; text: string }
}

// Store the original numbers, not references to a changing deck or training history.
const store = (mode: Mode) => 'blind-tape.growth.v1.' + mode

function validReport(report: GrowthReport, mode: Mode) {
  if (!report || typeof report.id !== 'string' || !Number.isSafeInteger(report.created) ||
      !Number.isFinite(new Date(report.created).getTime()) || !report.start || !report.end || !validRange(report)) {
    return false
  }
  const { scope, summary, ai } = report
  return (scope?.kind === 'week' || (scope?.kind === 'last' && Number.isSafeInteger(scope.count) && scope.count > 0)) &&
    summary?.task === 'growth' && summary.mode === mode && summary.period === scope.kind && typeof summary.firstOnly === 'boolean' &&
    validGrowthMetrics(mode, summary.current) &&
    (summary.previous === undefined || validGrowthMetrics(mode, summary.previous)) &&
    (ai === undefined || (ai && ['local', 'deepseek', 'glm'].includes(ai.provider) &&
      typeof ai.model === 'string' && !!ai.model && ai.model.length <= 96 &&
      typeof ai.text === 'string' && ai.text.trim().length > 0 && ai.text.length <= 4000))
}

type Archive = { reports: GrowthReport[]; error?: string }

function readRecords(mode: Mode): GrowthReport[] {
  try {
    const records = JSON.parse(localStorage.getItem(store(mode)) ?? '[]')
    if (Array.isArray(records)) return records
  } catch {
    // A damaged report archive must not prevent training or overwrite existing reports.
  }
  throw Error('无法读取本机历史报告。')
}

function readable(records: GrowthReport[], mode: Mode): Archive {
  const reports = records.filter((item) => validReport(item, mode))
  return records.length === reports.length ? { reports } : { reports, error: '部分历史报告无法读取，已保留原数据。' }
}

export function loadReports(mode: Mode): Archive {
  try {
    return readable(readRecords(mode), mode)
  } catch {
    return { reports: [], error: '无法读取本机历史报告。' }
  }
}

export function saveReport(report: GrowthReport): Archive {
  const { mode } = report.summary
  if (!validReport(report, mode)) throw Error('报告内容无效。')
  // Re-read before appending. Keep unreadable items intact, even though the list skips them.
  const records = [report, ...readRecords(mode)]
  try {
    localStorage.setItem(store(mode), JSON.stringify(records))
  } catch {
    throw Error('无法写入本机，请检查存储空间。')
  }
  return readable(records, mode)
}
