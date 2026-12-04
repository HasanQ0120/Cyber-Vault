// Pure game rules. No Reddit or Redis imports so they test directly.
import {
  type Contract,
  DUEL_CLOSE_PCT,
  DUEL_COURAGE_SHARDS,
  DUEL_CUTOFF_MINUTE,
  DUEL_WIN_SHARDS,
  type DuelOutcome,
  ENTRANCE,
  FLOORS,
  ITEMS,
  type Item,
  type Run,
  SCANS,
  type Seen,
  SIZE,
  type Tile,
  toolPrice,
} from '../shared/api.ts'

export type Floor = {
  door: number
  lasers: number[]
  gold: number[]
}

const LASERS = [6, 9, 12]
const GOLD = 6
const START_ENERGY = 10
const MODIFIERS = ['surge', 'optics', 'sale', 'solar'] as const
const DOOR_BONUS_ENERGY = 8
// The fewest moves anyone can start a sector with.
const SOLVE_BUDGET = 8

export function neighbours(i: number): number[] {
  const col = i % SIZE
  return [
    i - SIZE,
    i + SIZE,
    col > 0 ? i - 1 : -1,
    col < SIZE - 1 ? i + 1 : -1,
  ].filter(n => n >= 0 && n < SIZE * SIZE)
}

function manhattan(a: number, b: number): number {
  return (
    Math.abs(Math.floor(a / SIZE) - Math.floor(b / SIZE)) +
    Math.abs((a % SIZE) - (b % SIZE))
  )
}

export type Action = {move: number} | {scan: number}

/**
 * A route to the portal that never guesses, or undefined. It uses only what a
 * player is shown: radar numbers on visited tiles, scan results, Data Nodes
 * and the portal. `floor.lasers` is read only through those two clues.
 */
export function solve(floor: Floor): Action[] | undefined {
  const hazards = new Set(floor.lasers)
  const radar = (i: number): number =>
    neighbours(i).filter(n => hazards.has(n)).length
  const clues = new Map([[ENTRANCE, radar(ENTRANCE)]])
  const safe = new Set([ENTRANCE, floor.door, ...floor.gold])
  const bad = new Set<number>()
  const unknown = (i: number): number[] =>
    neighbours(i).filter(n => !safe.has(n) && !bad.has(n))
  const actions: Action[] = []
  let pos = ENTRANCE
  let moves = 0
  let scans = SCANS

  const scanAt = (at: number): void => {
    scans--
    actions.push({scan: at})
    ;(hazards.has(at) ? bad : safe).add(at)
  }

  while (moves < SOLVE_BUDGET) {
    // Deduce until nothing changes: no hazards left, or only hazards left.
    for (let again = true; again; ) {
      again = false
      for (const [i, near] of clues) {
        const open = unknown(i)
        const left = near - neighbours(i).filter(n => bad.has(n)).length
        if (!open.length || (left !== 0 && left !== open.length)) continue
        for (const n of open) (left ? bad : safe).add(n)
        again = true
      }
    }

    // Breadth-first over known-safe tiles: distance and first step to each.
    const reach = new Map([[pos, {distance: 0, first: pos}]])
    for (const [at, {distance, first}] of reach) {
      for (const n of neighbours(at)) {
        if (!safe.has(n) || reach.has(n)) continue
        reach.set(n, {distance: distance + 1, first: at === pos ? n : first})
      }
    }

    if (!reach.has(floor.door)) {
      const closer = (n: number): boolean =>
        manhattan(n, floor.door) < manhattan(pos, floor.door)
      const ahead = unknown(pos).find(closer)
      const blocked = !neighbours(pos).some(n => safe.has(n) && closer(n))
      if (scans && blocked && ahead !== undefined) {
        scanAt(ahead)
        continue
      }
    }

    const cost = (i: number): number =>
      (reach.get(i)?.distance ?? 0) + manhattan(i, floor.door)
    const reachable = [...reach.keys()].filter(i => i !== pos)
    let targets = reach.has(floor.door)
      ? [floor.door]
      : reachable.filter(i => !clues.has(i))
    // Nothing new to visit: walk to where a scan would still help.
    if (!targets.length && scans) {
      const here = unknown(pos)[0]
      if (here !== undefined) {
        scanAt(here)
        continue
      }
      targets = reachable.filter(i => unknown(i).length)
    }
    const target = targets.sort((a, b) => cost(a) - cost(b))[0]
    if (target === undefined) return

    pos = reach.get(target)?.first ?? pos
    moves++
    actions.push({move: pos})
    safe.add(pos)
    clues.set(pos, radar(pos))
    if (pos === floor.door) return actions
  }
}

function randomFloor(random: () => number, hazards: number): Floor {
  const pick = (n: number): number => Math.floor(random() * n)
  const doorCol = 1 + pick(5)
  // Carve a shortest path (6-8 steps) first; no hazards on it.
  const path = new Set([ENTRANCE])
  let row = SIZE - 1
  let col = ENTRANCE % SIZE
  while (row > 0 || col !== doorCol) {
    if (row > 0 && (col === doorCol || random() < 0.7)) row--
    else col += Math.sign(doorCol - col)
    path.add(row * SIZE + col)
  }
  const all = Array.from({length: SIZE * SIZE}, (_, i) => i)
  const take = (from: number[], n: number): number[] =>
    Array.from(
      {length: n},
      () => from.splice(pick(from.length), 1)[0] as number,
    )
  // The first move is never a blind guess: nothing hazardous beside the entrance.
  const beside = neighbours(ENTRANCE)
  const lasers = take(
    all.filter(i => !path.has(i) && !beside.includes(i)),
    hazards,
  )
  const gold = take(
    all.filter(i => i !== ENTRANCE && i !== doorCol && !lasers.includes(i)),
    GOLD,
  )
  return {door: doorCol, lasers, gold}
}

/** Redraw until the sector can be finished by deduction alone. */
export function makeFloor(floor: number, random = Math.random): Floor {
  const hazards = LASERS[floor - 1] as number
  for (let attempt = 0; ; attempt++) {
    // A day with no playable sector would be worse than a slightly easier one.
    const eased = Math.max(1, hazards - Math.floor(attempt / 200))
    const next = randomFloor(random, eased)
    if (solve(next)) return next
  }
}

export function makeFloors(): Floor[] {
  return Array.from({length: FLOORS}, (_, i) => makeFloor(i + 1))
}

function see(floor: Floor, i: number, tile: Tile): Seen {
  return {
    tile,
    near: neighbours(i).filter(n => floor.lasers.includes(n)).length,
  }
}

/** Per-floor part of a run, shared by the first floor and every deeper one. */
function enter(floor: Floor, number: number, contract: Contract) {
  return {
    floor: number,
    pos: ENTRANCE,
    door: floor.door,
    streak: 0,
    scans: contract === 'optics' ? SCANS + 1 : SCANS,
    cellUsed: false,
    scanned: {},
    gold: floor.gold,
    status: 'active' as const,
    seen: {[ENTRANCE]: see(floor, ENTRANCE, 'safe')},
  }
}

export function newRun(
  floors: Floor[],
  now: number,
  contract: Contract = 'standard',
): Run {
  return {
    ...enter(floors[0] as Floor, 1, contract),
    contract,
    energy: contract === 'solar' ? START_ENERGY + 2 : START_ENERGY,
    loot: 0,
    shield: false,
    hits: [],
    log: '',
    path: [100 + ENTRANCE],
    startedAt: now,
    playMs: 0,
    lastAt: now,
  }
}

function bust(
  run: Run,
  floor: Floor,
  now: number,
  reason: 'hazard' | 'energy',
): Run {
  const distance = manhattan(run.pos, floor.door)
  return {
    ...run,
    status: 'busted',
    loot: 0,
    energy: 0,
    endedAt: now,
    bust: {distance, dropped: run.loot, reason},
  }
}

/** Returns the next run, or undefined if the move is not allowed. */
export function move(
  run: Run,
  floors: Floor[],
  to: number,
  now: number,
): Run | undefined {
  if (run.status !== 'active' || !neighbours(run.pos).includes(to)) return
  const floor = floors[run.floor - 1] as Floor
  const visited = run.seen[to]
  // Data Nodes and hazards trigger only on the first visit.
  const tile: Tile = floor.lasers.includes(to)
    ? 'laser'
    : floor.gold.includes(to)
      ? 'gold'
      : 'safe'
  const fresh = visited ? 'safe' : tile
  const blocked = fresh === 'laser' && run.shield
  const next: Run = {
    ...run,
    pos: to,
    energy: run.energy - 1,
    shield: run.shield && !blocked,
    streak: fresh === 'gold' ? run.streak + 1 : 0,
    seen: {...run.seen, [to]: visited ?? see(floor, to, tile)},
    path: [...run.path, run.floor * 100 + to],
    hits: fresh === 'laser' ? [...run.hits, run.floor * 100 + to] : run.hits,
  }
  next.loot +=
    500 * run.floor * next.streak * (run.contract === 'surge' ? 2 : 1)
  // The first Data Node pulse marks its four neighbours: hazard or clear.
  if (fresh === 'gold') {
    for (const n of neighbours(to)) {
      if (!run.seen[n] && n !== floor.door) {
        next.scanned = {...next.scanned, [n]: floor.lasers.includes(n)}
      }
    }
  }
  // A hazard costs 3 moves in total.
  if (fresh === 'laser' && !blocked) next.energy -= 2
  next.log += blocked ? '🛡' : {safe: '⬛', gold: '💾', laser: '🔥'}[fresh]

  if (fresh === 'laser' && !blocked && run.floor > 1) {
    return bust(next, floor, now, 'hazard')
  }
  if (to === floor.door) {
    next.status = 'door'
    next.loot += 2000 * run.floor
    next.energy = Math.max(next.energy, 0) + DOOR_BONUS_ENERGY
    next.log += '🌀'
    return next
  }
  if (next.energy <= 0) return bust(next, floor, now, 'energy')
  return next
}

/** Check one neighbouring, unvisited tile from a distance. Uses one scan. */
export function scan(run: Run, floors: Floor[], at: number): Run | undefined {
  if (
    run.status !== 'active' ||
    run.scans <= 0 ||
    !neighbours(run.pos).includes(at) ||
    at === run.door ||
    run.gold.includes(at) ||
    run.seen[at] ||
    at in run.scanned
  ) {
    return
  }
  const floor = floors[run.floor - 1] as Floor
  return {
    ...run,
    scans: run.scans - 1,
    scanned: {...run.scanned, [at]: floor.lasers.includes(at)},
  }
}

export function buy(run: Run, item: Item): Run | undefined {
  if (!Object.hasOwn(ITEMS, item) || run.status !== 'active') return
  const price = toolPrice(item, run.contract)
  if (run.loot < price) return
  const paid = {...run, loot: run.loot - price}
  if (item === 'scan') return {...paid, scans: run.scans + 1}
  if (item === 'cell') {
    if (run.cellUsed) return
    return {...paid, energy: run.energy + 3, cellUsed: true}
  }
  if (run.shield) return
  return {...paid, shield: true}
}

export function cashOut(run: Run, now: number): Run | undefined {
  if (run.status !== 'door') return
  return {...run, status: 'escaped', endedAt: now}
}

export function goDeeper(run: Run, floors: Floor[]): Run | undefined {
  const floor = floors[run.floor]
  if (run.status !== 'door' || !floor) return
  return {
    ...run,
    ...enter(floor, run.floor + 1, run.contract),
    path: [...run.path, (run.floor + 1) * 100 + ENTRANCE],
  }
}

/** Roll a contract: `standardShare` of rolls are standard, the rest one twist. */
export function rollContract(
  random = Math.random,
  standardShare = 0.4,
): Contract {
  if (random() < standardShare) return 'standard'
  return MODIFIERS[Math.floor(random() * MODIFIERS.length)] as Contract
}

/** Is this duel day still taking entries? Closed from 23:45 UTC and at midnight. */
export function duelWindowOpen(date: string, now = new Date()): boolean {
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes()
  return date === now.toISOString().slice(0, 10) && minute < DUEL_CUTOFF_MINUTE
}

/** A duel run against the challenger's PTS: won, a close call, or short. */
export function duelOutcome(run: Run, target: number): DuelOutcome {
  const score = run.status === 'escaped' ? run.loot : 0
  const pct = target > 0 ? Math.floor((score / target) * 100) : 0
  if (score > target) return {kind: 'won', pct, bonus: DUEL_WIN_SHARDS}
  if (score >= target * DUEL_CLOSE_PCT) {
    return {kind: 'close', pct, bonus: DUEL_COURAGE_SHARDS}
  }
  return {kind: 'low', pct, bonus: 0}
}
