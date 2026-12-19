import type { WalkDraft, WalkEntry, WalkLength } from './walk'
import type { Drawing } from './drawings'

export type Bar = [date: string, open: number, high: number, low: number, close: number, volume: number]
export type Direction = 'up' | 'down'
export type Horizon = 1 | 3 | 5 | 10
export type Board = 'main' | 'chinext' | 'star' | 'bse' | 'index'
export type Tape = {
  id: string
  symbol: string
  legacySymbol?: string
  name: string
  theme: string
  bars: Bar[]
  kind: 'index' | 'stock'
  board: Board
  warmup: number[]
  warmupVolume: number[]
}
export type Mode = Board | 'all' | 'stock' | 'wrong' | 'stars' | 'new'
export type Study = 'VOL' | 'MARKET' | 'MACD' | 'RSI'
export type Provider = 'deepseek' | 'glm' | 'local'
export type Skill = { id: string; name: string; content: string }
export type Prediction = {
  provider: Provider
  model: string
  skill?: Pick<Skill, 'id' | 'name'> & { focus?: string[] }
  direction: Direction
  confidence: number
  reason: string
}
export type Entry = {
  drawings?: Drawing[]
  id: string
  caseId: string
  created: number
  day: string
  horizon: Horizon
  direction: Direction
  tags: string[]
  note: string
  confidence: number
  prediction?: Prediction
  ai?: string
  reflection?: string
}
export type Draft = Pick<Entry, 'tags' | 'note' | 'confidence'> & { direction?: Direction }
export type DateRange = { start: string; end: string }
export type Preferences = {
  goal: number
  practice?: 'walk' | 'predict'
  walkLength?: WalkLength
  horizon: Horizon
  dateRange?: DateRange
  dark: boolean
  averages: number[]
  studies: Study[]
  benchmark?: 'sh' | 'sz'
}
export type Training = {
  drawings?: Drawing[]
  mode: Mode
  id: string
  draft: Draft
  seen: string[]
  resultId?: string
  retryPeriod?: Horizon
  walk?: WalkDraft
}
export type Profile = {
  entries: Entry[]
  walks?: WalkEntry[]
  stars: string[]
  prefs: Preferences
  training: Training
  paused?: Training
}
