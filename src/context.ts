import market from './data/market.json' with { type: 'json' }
import snapshot from './data/comparison.json' with { type: 'json' }
import { capitalAt } from './capital.ts'
import { amountSummary } from './market.ts'
import type { RawGroup } from './compare'
import type { Board, Tape } from './types'

export const comparisonData = snapshot as unknown as {
  groups: RawGroup[]
  moves: Record<string, (number | null)[]>
  openings: Record<string, [number, number]>
  symbols: string[]
  boards: Board[]
  peers: Record<string, string[]>
}
const daily = market as Record<string, number[]>
export const marketDates = Object.keys(daily).sort()
const sessions = new Map(marketDates.map((d, i) => [d, i]))
const peerGroups = new Map(Object.entries(comparisonData.peers)
  .flatMap(([name, members]) => members.map(member => [member, { name, members }] as const)))

export function openingBackdrop(tape: Tape, index: number) {
  const day = tape.bars[index][0]
  const open = comparisonData.openings[day]
  const prev = daily[tape.bars[index - 1][0]]
  if (!open || !prev) return
  return { sh: (open[0] / prev[1] - 1) * 100, sz: (open[1] / prev[2] - 1) * 100 }
}

export function backdrop(tape: Tape, index: number) {
  const date = tape.bars[index]?.[0]
  const i = sessions.get(date)
  if (i === undefined || i < 5) return
  const prev = daily[marketDates[i - 1]]
  const changes = comparisonData.moves[date] ?? []
  const valid = changes.filter((v): v is number => v !== null)
  const stock = tape.kind === 'stock'
  const sameBoard = stock ? changes.filter((v, i): v is number =>
    v !== null && comparisonData.boards[i] === tape.board) : []
  const own = changes[comparisonData.symbols.indexOf(tape.symbol)]
  const board = sameBoard.length ? {
    count: sameBoard.length,
    up: sameBoard.filter(v => v > 0).length,
    rank: own == null ? undefined : 1 + sameBoard.filter(v => v > own).length,
  } : undefined
  const group = stock ? peerGroups.get(tape.symbol) : undefined
  const peers = (group?.members ?? []).flatMap(symbol => {
    const bps = changes[comparisonData.symbols.indexOf(symbol)]
    return bps == null ? [] : [{ symbol, change: bps / 100 }]
  }).sort((a, b) => b.change - a.change)
  return {
    ...amountSummary(date),
    sh: (daily[date][1] / prev[1] - 1) * 100, sz: (daily[date][2] / prev[2] - 1) * 100,
    count: valid.length, up: valid.filter(v => v > 0).length, down: valid.filter(v => v < 0).length,
    capital: stock ? capitalAt(tape.symbol, date) : undefined,
    board, group: group?.name, peers,
  }
}
