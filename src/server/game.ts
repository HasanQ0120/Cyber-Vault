// Pure game rules. No Reddit or Redis imports so they test directly.
import {
  diagonals,
  ENTRANCE,
  FLOORS,
  ITEMS,
  type Item,
  type Run,
  SCANS,
  type Seen,
  SIZE,
  type Tile,
} from '../shared/api.ts'

export type Floor = {
  door: number
  lasers: number[]
  gold: number[]
  fever: number
}

const LASERS = [9, 11, 13]
const GOLD = 6
const START_ENERGY = 10
const DOOR_BONUS_ENERGY = 8

export function neighbours(i: number): number[] {
  const col = i % SIZE
  return [
    i - SIZE,
    i + SIZE,
    col > 0 ? i - 1 : -1,
    col < SIZE - 1 ? i + 1 : -1,
  ].filter(n => n >= 0 && n < SIZE * SIZE)
}

export function makeFloor(floor: number, random = Math.random): Floor {
  const pick = (n: number): number => Math.floor(random() * n)
  const doorCol = 1 + pick(5)
  // Carve a shortest path (6-8 steps) first; no lasers or fever tile on it.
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
  const lasers = take(
    all.filter(i => !path.has(i)),
    LASERS[floor - 1] as number,
  )
  const gold = take(
    all.filter(i => i !== ENTRANCE && i !== doorCol && !lasers.includes(i)),
    GOLD,
  )
  const fever = take(
    all.filter(i => !path.has(i) && !lasers.includes(i) && !gold.includes(i)),
    1,
  )[0] as number
  return {door: doorCol, lasers, gold, fever}
}

export function makeFloors(): Floor[] {
  return Array.from({length: FLOORS}, (_, i) => makeFloor(i + 1))
}

function see(floor: Floor, i: number, tile: Tile): Seen {
  const laser = (n: number): boolean => floor.lasers.includes(n)
  const seen: Seen = {tile, near: neighbours(i).filter(laser).length}
  if (tile === 'gold') seen.diag = diagonals(i).some(laser)
  return seen
}

/** Per-floor part of a run, shared by the first floor and every deeper one. */
function enter(floor: Floor, number: number) {
  return {
    floor: number,
    pos: ENTRANCE,
    door: floor.door,
    streak: 0,
    scans: SCANS,
    cellUsed: false,
    scanned: {},
    gold: floor.gold,
    fever: floor.fever,
    status: 'active' as const,
    seen: {[ENTRANCE]: see(floor, ENTRANCE, 'safe')},
  }
}

export function newRun(floors: Floor[], now: number): Run {
  return {
    ...enter(floors[0] as Floor, 1),
    energy: START_ENERGY,
    loot: 0,
    shield: false,
    log: '',
    path: [100 + ENTRANCE],
    startedAt: now,
  }
}

function bust(run: Run, floor: Floor, now: number, dropped: number): Run {
  const distance =
    Math.abs(Math.floor(run.pos / SIZE) - Math.floor(floor.door / SIZE)) +
    Math.abs((run.pos % SIZE) - (floor.door % SIZE))
  return {
    ...run,
    status: 'busted',
    loot: 0,
    energy: 0,
    endedAt: now,
    bust: {distance, dropped, lasers: floor.lasers},
  }
}

/** Returns the next run, or undefined if the move is not allowed. */
export function move(
  run: Run,
  floors: Floor[],
  to: number,
  now: number,
  random = Math.random,
): Run | undefined {
  if (run.status !== 'active' || !neighbours(run.pos).includes(to)) return
  const floor = floors[run.floor - 1] as Floor
  const visited = run.seen[to]
  // Gold, lasers and the fever tile trigger only on the first visit.
  const tile: Tile = floor.lasers.includes(to)
    ? 'laser'
    : floor.gold.includes(to)
      ? 'gold'
      : floor.fever === to
        ? 'fever'
        : 'safe'
  const fresh = visited ? 'safe' : tile
  const blocked = fresh === 'laser' && run.shield
  const won = fresh === 'fever' ? random() < 0.5 : undefined
  const seen = visited ?? see(floor, to, tile)
  const next: Run = {
    ...run,
    pos: to,
    energy: run.energy - 1,
    shield: run.shield && !blocked,
    streak: fresh === 'gold' ? run.streak + 1 : 0,
    seen: {...run.seen, [to]: won === undefined ? seen : {...seen, won}},
    path: [...run.path, run.floor * 100 + to],
  }
  next.loot += 500 * run.floor * next.streak
  // A laser costs 3 moves in total, a lost gamble 1 + 2.
  if (fresh === 'laser' && !blocked) next.energy -= 2
  if (won === true) next.loot *= 2
  if (won === false) next.energy -= 2
  next.log += blocked
    ? '🛡'
    : {safe: '⬛', gold: '💰', laser: '🔥', fever: '🎰'}[fresh]

  if (fresh === 'laser' && !blocked && run.floor > 1) {
    return bust(next, floor, now, next.loot)
  }
  if (to === floor.door) {
    next.status = 'door'
    next.loot += 2000 * run.floor
    next.energy = Math.max(next.energy, 0) + DOOR_BONUS_ENERGY
    next.log += '🚪'
    return next
  }
  if (next.energy <= 0) return bust(next, floor, now, next.loot)
  return next
}

/** Check one neighbouring, unvisited tile from a distance. Uses one scan. */
export function scan(run: Run, floors: Floor[], at: number): Run | undefined {
  if (
    run.status !== 'active' ||
    run.scans <= 0 ||
    !neighbours(run.pos).includes(at) ||
    at === run.door ||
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
  const {price} = ITEMS[item]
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
    ...enter(floor, run.floor + 1),
    path: [...run.path, (run.floor + 1) * 100 + ENTRANCE],
  }
}
