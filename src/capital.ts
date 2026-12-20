import snapshot from './data/capital.json' with { type: 'json' }

const sessions = new Map(snapshot.dates.map((day, index) => [day, index]))
const series: Record<string, number[]> = snapshot.bySymbol

export type Capital = { total?: number; float?: number }

/** Exact historical close only. Input is a stock's six-digit code. Output unit is 亿元. */
export function capitalAt(symbol: string, day: string): Capital | undefined {
  const index = sessions.get(day)
  if (index === undefined || !Object.hasOwn(series, symbol)) return
  const row = series[symbol]
  if (index < row[0]) return
  const offset = 1 + (index - row[0]) * 2
  const total = row[offset], float = row[offset + 1]
  if (!total && !float) return
  return { total: total ? total / 100 : undefined, float: float ? float / 100 : undefined }
}
