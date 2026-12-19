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
export type Entry = {
  id: string
  caseId: string
  created: number
  day: string
  horizon: Horizon
  direction: Direction
  tags: string[]
  note: string
  confidence: number
  ai?: string
  reflection?: string
}
export type Draft = Pick<Entry, 'tags' | 'note' | 'confidence'> & { direction?: Direction }
export type Preferences = {
  goal: number
  horizon: Horizon
  dark: boolean
  averages: number[]
  studies: Study[]
  benchmark?: 'sh' | 'sz'
}
export type Profile = {
  entries: Entry[]
  stars: string[]
  prefs: Preferences
  training: { mode: Mode; id: string; draft: Draft; seen: string[]; resultId?: string; retryPeriod?: Horizon }
}
