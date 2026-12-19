import { evaluate, stats, type Scored } from './engine.ts'
import type { Horizon, Prediction } from './types'

export function predictionMode({ skill }: Pick<Prediction, 'skill'>) {
  return !skill ? '原生 AI' : skill.focus ? '分析重点（旧版）' : '完整 Skill'
}

export function predictionKey({ provider, model, skill }: Prediction) {
  return JSON.stringify([provider, model, skill?.id, predictionMode({ skill })])
}

export function predictionOutcome({ tape, horizon, prediction }: Scored) {
  if (prediction) return evaluate(tape, { horizon, direction: prediction.direction }).outcome
}

export function predictionStats(items: Scored[], firstOnly: boolean, horizon?: Horizon) {
  const groups = new Map<string, Scored[]>()
  for (const e of items) {
    if (!e.prediction || (horizon && e.horizon !== horizon)) continue
    const key = predictionKey(e.prediction)
    const group = groups.get(key)
    if (group) group.push(e)
    else groups.set(key, [e])
  }
  return Array.from(groups, ([key, group]) => {
    const { provider, model, skill } = group[0].prediction!
    // Entries are newest first. Keep the earliest paired attempt per case within each group.
    const rows = firstOnly ? [...new Map(group.map((e) => [e.caseId, e])).values()] : group
    const ai = stats(rows.map((e) => ({ ...e, outcome: predictionOutcome(e)! })))
    return { key, provider, model, skill, ai, user: stats(rows) }
  })
}
