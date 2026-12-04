// Pure rules for what outlives a run: shards, gear, streak, expedition log.
import {
  CONTRACTS,
  CROWNS,
  type DuelInfo,
  type Profile,
  type Run,
  SHARD_RATE,
  SHARDS_PER_SECTOR,
  SKINS,
  type SkinId,
  SYNDICATE_BONUS,
  SYNDICATE_TARGET,
} from '../shared/api.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const FIRST_DAY = '2026-12-01' // Expedition #1

export type Stored = Profile & {
  /** Last UTC day that counts toward the streak. */
  lastDay: string
  /** Syndicate bonus owed per day, paid once that day's target is cracked. */
  due: {[date: string]: number}
}

export function newProfile(): Stored {
  return {
    shards: 0,
    owned: ['rookie', 'cyan', 'grid'],
    avatar: 'rookie',
    trail: 'cyan',
    card: 'grid',
    streak: 0,
    streakShield: false,
    lastDay: '',
    due: {},
  }
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS)
}

/** A daily run ended: award Tech Shards and move the streak. */
export function endRun(p: Stored, run: Run, date: string): Stored {
  const next = {...p, due: {...p.due}}
  const escaped = run.status === 'escaped'
  if (escaped) {
    const earned =
      Math.round(run.loot * SHARD_RATE) + SHARDS_PER_SECTOR * run.floor
    next.shards += earned
    next.due[date] = Math.round(earned * SYNDICATE_BONUS)
  }
  // An old run finished after a newer day must not rewrite the streak.
  if (p.lastDay && daysBetween(p.lastDay, date) <= 0) return next
  const alive = p.lastDay !== '' && daysBetween(p.lastDay, date) === 1
  if (escaped) {
    next.streak = (alive ? p.streak : 0) + 1
    next.lastDay = date
    if (next.streak === 7) next.streakShield = true
  } else if (alive && p.streakShield) {
    next.streakShield = false
    next.lastDay = date
  } else {
    next.streak = 0
  }
  return next
}

/** Pay bonuses for cracked days; forget days whose totals have expired. */
export function settle(
  p: Stored,
  totals: {[date: string]: number},
  today: string,
): Stored {
  const next = {...p, due: {...p.due}}
  for (const [date, bonus] of Object.entries(p.due)) {
    if ((totals[date] ?? 0) >= SYNDICATE_TARGET) {
      next.shards += bonus
      delete next.due[date]
    } else if (daysBetween(date, today) > 6) {
      delete next.due[date]
    }
  }
  return next
}

/** What the player sees: a missed day already shows as a broken streak. */
export function publicProfile(p: Stored, today: string): Profile {
  const {lastDay, due: _, ...rest} = p
  const broken = !lastDay || daysBetween(lastDay, today) > 1
  return {...rest, streak: broken ? 0 : rest.streak}
}

/** Buy if needed, then wear. Undefined if unknown or unaffordable. */
export function useSkin(p: Stored, id: SkinId): Stored | undefined {
  if (!Object.hasOwn(SKINS, id)) return
  const skin = SKINS[id]
  const owned = p.owned.includes(id)
  if (!owned && p.shards < skin.price) return
  const next = {
    ...p,
    shards: owned ? p.shards : p.shards - skin.price,
    owned: owned ? p.owned : [...p.owned, id],
  }
  if (skin.kind === 'avatar') return {...next, avatar: id as Stored['avatar']}
  if (skin.kind === 'trail') return {...next, trail: id as Stored['trail']}
  return {...next, card: id as Stored['card']}
}

/** `👑 #1 Apex Explorer • ` for a top-3 place; nothing for anyone else. */
export function crownPrefix(rank: number | undefined): string {
  const title =
    rank && Object.hasOwn(CROWNS, rank) ? CROWNS[rank as 1 | 2 | 3] : ''
  return title ? `👑 #${rank} ${title} • ` : ''
}

/** Spoiler-free: outcomes in order, never directions. */
export function expeditionLog(
  run: Run,
  name: string,
  date: string,
  streak: number,
  rank?: number,
): string {
  const result =
    run.status === 'escaped'
      ? `EXTRACTED Sector ${run.floor} (${run.loot.toLocaleString('en-US')} PTS)`
      : `SIGNAL LOST in Sector ${run.floor}`
  const seconds = Math.round((run.playMs ?? 0) / 1000)
  const flame = streak > 1 ? ` 🔥${streak}` : ''
  const number = daysBetween(FIRST_DAY, date) + 1
  const contract =
    run.contract === 'standard' ? '' : ` · ${CONTRACTS[run.contract].label}`
  return `${crownPrefix(rank)}[Expedition #${number}] u/${name}${flame} — ${result} in ${seconds}s${contract}\n\n${run.log}`
}

/** Duel awards go to the bank; a duel never changes the streak or the day's goal. */
export function awardDuel(p: Stored, run: Run): Stored {
  return {...p, shards: p.shards + (run.duel?.bonus ?? 0)}
}

/** The [DUEL WON] comment, built on the server from the player's own result. */
export function duelLog(
  run: Run,
  name: string,
  duel: DuelInfo,
  rank?: number,
): string {
  const seconds = Math.round((run.playMs ?? 0) / 1000)
  const target = duel.target.toLocaleString('en-US')
  const score = run.loot.toLocaleString('en-US')
  const contract =
    run.contract === 'standard' ? '' : ` · ${CONTRACTS[run.contract].label}`
  return `${crownPrefix(rank)}[DUEL WON] u/${name} beat u/${duel.challenger}'s ${target} PTS with ${score} PTS in ${seconds}s${contract}\n\n${run.log}`
}
