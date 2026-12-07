import {context, redis} from '@devvit/web/server'
import {
  type AvatarId,
  type CardId,
  type ChampionRsp,
  CONTRACTS,
  type Contract,
  type DuelInfo,
  GHOST_POOL,
  type Ghosts,
  HAZARD_PIN,
  type Mode,
  PIN_CAP,
  PIONEER_BONUS,
  PIONEERS,
  type Pin,
  type Run,
  type Score,
  SIZE,
  type TrailId,
} from '../shared/api.ts'
import {
  duelOutcome,
  duelWindowOpen,
  type Floor,
  makeFloors,
  newRun,
  rollContract,
} from './game.ts'
import {
  awardDuel,
  daysBetween,
  endRun,
  newProfile,
  publicProfile,
  type Stored,
  settle,
} from './profile.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const TTL_MS = {daily: 7 * DAY_MS, practice: 60 * 60 * 1000}
const DAY_TTL_S = TTL_MS.daily / 1000
// A profile is kept while the player keeps playing: each save renews it.
const PROFILE_TTL_MS = 365 * DAY_MS

export type Game = {floors: Floor[]; run: Run}
type Meta = {
  streak: number
  trail: TrailId
  avatar: AvatarId
  card: CardId
  path: number[]
  pioneer: boolean
}

// Leaderboard score: loot first, then the faster time.
const TIME_SLOTS = 10_000
const boardScore = (loot: number, seconds: number): number =>
  loot * TIME_SLOTS + TIME_SLOTS - 1 - Math.min(seconds, TIME_SLOTS - 1)

export function today(): string {
  return new Date().toISOString().slice(0, 10) // UTC
}

/** The day the current post belongs to; posts without one count as today. */
export function postDate(): string {
  const date = context.postData?.date
  return typeof date === 'string' ? date : today()
}

// The version in a key is bumped when the stored shape changes.
/** The Boss Duel this post is for, if any. */
export function duelId(): string | undefined {
  const id = context.postData?.duelId
  return typeof id === 'string' ? id : undefined
}

function gameKey(mode: Mode, userId: string): string {
  if (mode === 'duel') return `duelrun:1:${duelId()}:${userId}`
  return mode === 'daily'
    ? `run:6:${postDate()}:${userId}`
    : `practice:6:${userId}`
}
const duelsKey = (): string => `duels:${postDate()}`
const shardsKey = (userId: string): string => `shards:${userId}`
const boardKey = (): string => `lb:${postDate()}`
const metaKey = (): string => `lbmeta:${postDate()}`
const totalKey = (date: string): string => `syndicate_total:${date}`
const pinKey = (floor: number): string => `pins:${postDate()}:${floor}`
const playersKey = (): string => `players:${postDate()}`
const ghostPoolKey = (floor: number): string =>
  `ghostpool:${postDate()}:${floor}`
const pickKey = (floor: number, userId: string): string =>
  `ghostpick:${postDate()}:${floor}:${userId}`
const pioneerKey = (): string => `pioneers:${postDate()}`

const profileExpiry = (): Date => new Date(Date.now() + PROFILE_TTL_MS)

function expiry(mode: Mode | 'daily'): Date {
  return new Date(
    Date.now() + TTL_MS[mode === 'practice' ? 'practice' : 'daily'],
  )
}

/**
 * The day's contract: rolled once when anyone first needs it, then saved, so
 * nobody can look ahead and it never changes during the day.
 */
export async function dbDailyContract(): Promise<Contract> {
  const key = `contract:${postDate()}`
  let saved = await redis.get(key)
  // An old post never gets a fresh roll; it is shown as a plain day.
  if (!saved && postDate() === today()) {
    // NX: if two players race, only one roll is kept.
    await redis.set(key, rollContract(), {
      nx: true,
      expiration: expiry('daily'),
    })
    saved = await redis.get(key)
  }
  return saved && Object.hasOwn(CONTRACTS, saved)
    ? (saved as Contract)
    : 'standard'
}

/** The one shared vault for today; the first caller creates it. */
async function dailyFloors(): Promise<Floor[]> {
  const key = `vault:3:${postDate()}`
  if (!(await redis.get(key))) {
    // NX: if two players race, only one vault is kept.
    await redis.set(key, JSON.stringify(makeFloors()), {
      nx: true,
      expiration: expiry('daily'),
    })
  }
  const floors = await redis.get(key)
  if (!floors) throw Error('no vault')
  return JSON.parse(floors)
}

export async function dbGetGame(
  mode: Mode,
  userId: string,
): Promise<Game | undefined> {
  const json = await redis.get(gameKey(mode, userId))
  return json ? JSON.parse(json) : undefined
}

/** A duel's own sector seed, shared by everyone who accepts that duel. */
async function duelFloors(id: string): Promise<Floor[]> {
  const key = `duelvault:1:${id}`
  if (!(await redis.get(key))) {
    await redis.set(key, JSON.stringify(makeFloors()), {
      nx: true,
      expiration: expiry('daily'),
    })
  }
  const floors = await redis.get(key)
  if (!floors) throw Error('no duel vault')
  return JSON.parse(floors)
}

export async function dbStartGame(mode: Mode, userId: string): Promise<void> {
  const id = duelId()
  const floors =
    mode === 'daily'
      ? await dailyFloors()
      : mode === 'duel' && id
        ? await duelFloors(id)
        : makeFloors()
  // Daily and duel runs play under the day's contract. Practice: random.
  const contract =
    mode === 'practice'
      ? rollContract(Math.random, 0.5)
      : await dbDailyContract()
  const run = newRun(floors, Date.now(), contract)
  const game: Game = {floors, run: mode === 'duel' ? {...run, duelId: id} : run}
  await redis.set(gameKey(mode, userId), JSON.stringify(game), {
    // Daily and duel runs are never overwritten; practice always restarts.
    nx: mode !== 'practice',
    expiration: expiry(mode === 'practice' ? 'practice' : 'daily'),
  })
}

async function readProfile(userId: string): Promise<Stored> {
  const json = await redis.get(shardsKey(userId))
  const base = newProfile()
  if (!json) return base
  const saved = JSON.parse(json)
  // Older saves lack newer free items: keep them owned.
  const owned = [...new Set([...base.owned, ...(saved.owned ?? [])])]
  return {...base, ...saved, owned}
}

/**
 * Apply one change atomically, so parallel requests cannot try several tiles
 * from the same position. When a daily run ends, shards, streak, leaderboard
 * and syndicate total move in the same transaction. Undefined means refused or
 * lost the race.
 */
export async function dbUpdateRun(
  mode: Mode,
  userId: string,
  change: (game: Game) => Run | undefined,
): Promise<{before: Run; run: Run} | undefined> {
  const key = gameKey(mode, userId)
  const tx = await redis.watch(key, shardsKey(userId))
  const json = await redis.get(key)
  const game: Game | undefined = json ? JSON.parse(json) : undefined
  const next = game && change(game)
  const duel = mode === 'duel' ? await dbDuelInfo() : null
  if (!game || !next || (mode === 'duel' && !duel)) {
    await tx.unwatch()
    return
  }
  const changed = stamp(game.run, next)
  const over = changed.status === 'escaped' || changed.status === 'busted'
  const ended =
    mode !== 'practice' && over && game.run.status !== changed.status
  // Yesterday's board is final: a run that finishes after midnight still pays
  // its shards and streak, but no longer changes standings or Pioneer slots.
  const open = postDate() === today()
  let run = changed
  if (ended && mode === 'daily' && run.status === 'escaped' && open) {
    run = await withPioneerBonus(run, userId)
  }
  if (ended && duel) run = {...run, duel: duelOutcome(run, duel.target)}
  const stored = ended ? await readProfile(userId) : undefined
  const profile = stored
    ? mode === 'duel'
      ? awardDuel(stored, run)
      : endRun(stored, run, postDate())
    : undefined

  const {username} = context
  const seconds = Math.round((run.playMs ?? 0) / 1000)
  // A duel win lifts the winner's score on today's board, never anyone's down.
  const prior =
    mode === 'duel' && username
      ? await redis.zScore(boardKey(), username)
      : undefined
  const duelScore = boardScore(run.loot, seconds)
  const lifts =
    ended &&
    open &&
    run.duel?.kind === 'won' &&
    !!username &&
    (prior === undefined || duelScore > prior)
  const priorMeta = lifts && username ? await readMeta(username) : undefined

  await tx.multi()
  await tx.set(key, JSON.stringify({floors: game.floors, run}), {
    expiration: expiry(mode === 'practice' ? 'practice' : 'daily'),
  })
  if (profile) {
    await tx.set(shardsKey(userId), JSON.stringify(profile), {
      expiration: profileExpiry(),
    })
  }
  if (
    profile &&
    mode === 'daily' &&
    run.status === 'escaped' &&
    username &&
    open
  ) {
    await tx.zAdd(boardKey(), {
      member: username,
      score: boardScore(run.loot, seconds),
    })
    const meta: Meta = {
      streak: profile.streak,
      trail: profile.trail,
      avatar: profile.avatar,
      card: profile.card,
      path: run.path,
      pioneer: !!run.pioneer,
    }
    await tx.hSet(metaKey(), {[username]: JSON.stringify(meta)})
    await tx.incrBy(totalKey(postDate()), run.loot)
    for (const k of [boardKey(), metaKey(), totalKey(postDate())]) {
      await tx.expire(k, DAY_TTL_S)
    }
  }
  if (profile && lifts && username) {
    await tx.zAdd(boardKey(), {member: username, score: duelScore})
    const meta: Meta = {
      streak: publicProfile(profile, today()).streak,
      trail: profile.trail,
      avatar: profile.avatar,
      card: profile.card,
      path: run.path,
      pioneer: priorMeta?.pioneer ?? false,
    }
    await tx.hSet(metaKey(), {[username]: JSON.stringify(meta)})
    for (const k of [boardKey(), metaKey()]) await tx.expire(k, DAY_TTL_S)
  }
  const done = await tx.exec()
  if (!done?.length) return
  // The run is saved; a lost ghost must not fail it.
  if (profile && mode === 'daily') {
    await recordGhosts(run, userId, profile.trail).catch(console.error)
  }
  return {before: game.run, run}
}

const IDLE_CAP_MS = 30_000 // thinking longer than this between moves is not counted

/** Add the time since the last action, counting at most IDLE_CAP_MS of it. */
function stamp(before: Run, after: Run): Run {
  const now = Date.now()
  const gap = Math.max(0, now - (before.lastAt ?? before.startedAt))
  const playMs = (before.playMs ?? 0) + Math.min(gap, IDLE_CAP_MS)
  return {...after, playMs, lastAt: now}
}

/**
 * The first PIONEERS daily extractions get a bonus. A player holds at most one
 * slot however many requests they send, so nobody can burn slots by spamming.
 * The rank is saved, so a retried request gets the same answer.
 */
async function withPioneerBonus(run: Run, userId: string): Promise<Run> {
  const key = pioneerKey()
  if ((await redis.hSetNX(key, userId, '0')) === 1) {
    await redis.hSet(key, {[userId]: `${await redis.hLen(key)}`})
    await redis.expire(key, DAY_TTL_S)
  }
  const rank = Number(await redis.hGet(key, userId))
  if (!(rank >= 1 && rank <= PIONEERS)) return run
  return {
    ...run,
    loot: Math.round(run.loot * (1 + PIONEER_BONUS)),
    pioneer: true,
  }
}

export async function dbPioneersLeft(): Promise<number> {
  return Math.max(0, PIONEERS - (await redis.hLen(pioneerKey())))
}

/** Change a profile atomically. Undefined means refused or lost the race. */
export async function dbUpdateProfile(
  userId: string,
  change: (profile: Stored) => Stored | undefined,
): Promise<Stored | undefined> {
  const tx = await redis.watch(shardsKey(userId))
  const next = change(await readProfile(userId))
  if (!next) {
    await tx.unwatch()
    return
  }
  await tx.multi()
  await tx.set(shardsKey(userId), JSON.stringify(next), {
    expiration: profileExpiry(),
  })
  const done = await tx.exec()
  return done?.length ? next : undefined
}

export async function dbSyndicateTotal(date: string): Promise<number> {
  return Number((await redis.get(totalKey(date))) ?? 0)
}

/** The profile, with any newly earned syndicate bonus paid first. */
export async function dbGetProfile(userId: string): Promise<Stored> {
  const profile = await readProfile(userId)
  const dates = Object.keys(profile.due).filter(
    date => daysBetween(date, today()) <= 7,
  )
  const totals: {[date: string]: number} = {}
  for (const date of dates) totals[date] = await dbSyndicateTotal(date)
  const paid = settle(profile, totals, today())
  if (Object.keys(paid.due).length === Object.keys(profile.due).length) {
    return profile
  }
  const saved = await dbUpdateProfile(userId, p => settle(p, totals, today()))
  return saved ?? profile
}

type PoolRecord = {
  user: string
  trail: TrailId
  tiles: number[]
  hits: number[]
}
type Pick = {trail: TrailId; tiles: number[]; zones: number[]}

/**
 * Keep this run's route for each sector it played, in a capped pool of the
 * newest GHOST_POOL. Hazard tiles are left out of the route.
 */
async function recordGhosts(
  run: Run,
  userId: string,
  trail: TrailId,
): Promise<void> {
  for (let floor = 1; floor <= run.floor; floor++) {
    const inFloor = (spot: number): boolean => Math.floor(spot / 100) === floor
    const hits = run.hits.filter(inFloor).map(spot => spot % 100)
    const tiles = [
      ...new Set(run.path.filter(inFloor).map(spot => spot % 100)),
    ].filter(tile => !hits.includes(tile))
    if (!tiles.length) continue
    const key = ghostPoolKey(floor)
    const record: PoolRecord = {user: userId, trail, tiles, hits}
    await redis.zAdd(key, {member: JSON.stringify(record), score: Date.now()})
    const size = await redis.zCard(key)
    if (size > GHOST_POOL) {
      await redis.zRemRangeByRank(key, 0, size - GHOST_POOL - 1)
    }
    await redis.expire(key, DAY_TTL_S)
  }
}

/** A hazard's danger zone is centred up to one tile away, so it is never exact. */
function fuzzyCentre(tile: number): number {
  const shift = (): number => Math.floor(Math.random() * 3) - 1
  const clamp = (n: number): number => Math.min(SIZE - 1, Math.max(0, n))
  const row = clamp(Math.floor(tile / SIZE) + shift())
  const col = clamp((tile % SIZE) + shift())
  return row * SIZE + col
}

/** One random ghost per player per sector, chosen once and then kept. */
async function pickGhost(
  userId: string,
  floor: number,
): Promise<Pick | undefined> {
  const key = pickKey(floor, userId)
  let saved = await redis.get(key)
  if (!saved) {
    const size = await redis.zCard(ghostPoolKey(floor))
    if (!size) return
    const pool = await redis.zRange(ghostPoolKey(floor), 0, size - 1, {
      by: 'rank',
    })
    const chosen = pool[Math.floor(Math.random() * pool.length)]
    if (!chosen) return
    const record = JSON.parse(chosen.member) as PoolRecord
    const pick: Pick = {
      trail: record.trail,
      // Only the first half: a hint, never a route to the portal to copy.
      tiles: record.tiles.slice(0, Math.ceil(record.tiles.length / 2)),
      zones: record.hits.slice(-2).map(fuzzyCentre), // the 1-2 most recent
    }
    // NX: parallel requests keep the first choice.
    await redis.set(key, JSON.stringify(pick), {
      nx: true,
      expiration: expiry('daily'),
    })
    saved = await redis.get(key)
  }
  return saved ? (JSON.parse(saved) as Pick) : undefined
}

export async function dbGhosts(userId: string, floor: number): Promise<Ghosts> {
  const ghosts: Ghosts = {steps: {}, zones: [], pins: await dbPins(floor)}
  const pick = await pickGhost(userId, floor)
  if (pick) {
    for (const tile of pick.tiles) ghosts.steps[tile] = pick.trail
    ghosts.zones.push(...pick.zones)
  }
  // A hazard marker glows as a 3×3 zone around the (safe) marked tile.
  for (const pin of ghosts.pins) {
    if (pin.message === HAZARD_PIN) ghosts.zones.push(pin.tile)
  }
  return ghosts
}

/** The newest PIN_CAP markers, newest first. */
async function dbPins(floor: number): Promise<Pin[]> {
  const size = await redis.zCard(pinKey(floor))
  if (!size) return []
  const rows = await redis.zRange(pinKey(floor), 0, size - 1, {by: 'rank'})
  return rows.map(row => JSON.parse(row.member) as Pin).reverse()
}

export async function dbAddPin(floor: number, pin: Pin): Promise<void> {
  const key = pinKey(floor)
  await redis.zAdd(key, {member: JSON.stringify(pin), score: Date.now()})
  const size = await redis.zCard(key)
  if (size > PIN_CAP) await redis.zRemRangeByRank(key, 0, size - PIN_CAP - 1)
  await redis.expire(key, DAY_TTL_S)
}

/** Counted once per player, however often this is called. */
export async function dbCountPlayer(userId: string): Promise<void> {
  await redis.hSetNX(playersKey(), userId, '1')
  await redis.expire(playersKey(), DAY_TTL_S)
}

export async function dbPlayerCount(): Promise<number> {
  return redis.hLen(playersKey())
}

function toScore(name: string, score: number, meta?: Meta): Score {
  return {
    name,
    loot: Math.floor(score / TIME_SLOTS),
    seconds: TIME_SLOTS - 1 - (score % TIME_SLOTS),
    streak: meta?.streak ?? 0,
    trail: meta?.trail ?? 'cyan',
    avatar: meta?.avatar ?? 'rookie',
    card: meta?.card ?? 'grid',
    pioneer: meta?.pioneer ?? false,
  }
}

async function readMeta(name: string): Promise<Meta | undefined> {
  const json = await redis.hGet(metaKey(), name)
  return json ? JSON.parse(json) : undefined
}

async function ranked(start: number, stop: number) {
  return redis.zRange(boardKey(), start, stop, {by: 'rank', reverse: true})
}

export async function dbTopScores(): Promise<Score[]> {
  const rows = await ranked(0, 9)
  return Promise.all(
    rows.map(async ({member, score}) =>
      toScore(member, score, await readMeta(member)),
    ),
  )
}

/** One line comparing this player with the explorer ranked just above. */
export async function dbRival(username: string): Promise<string | null> {
  const own = await redis.zScore(boardKey(), username)
  const ascending = await redis.zRank(boardKey(), username)
  if (own === undefined || ascending === undefined) return null
  const rank = (await redis.zCard(boardKey())) - ascending // 1 = best
  if (rank === 1) return 'You are #1 today. Hold the top spot!'
  const [above] = await ranked(rank - 2, rank - 2)
  if (!above) return null
  const them = toScore(above.member, above.score)
  const you = toScore(username, own)
  if (them.loot === you.loot) {
    return `You are #${rank}: tied on PTS with u/${them.name}, but slower.`
  }
  const gap = (them.loot - you.loot).toLocaleString('en-US')
  return `You are #${rank}: just ${gap} PTS behind u/${them.name}.`
}

export async function dbChampion(): Promise<ChampionRsp | undefined> {
  const [best] = await ranked(0, 0)
  const meta = best && (await readMeta(best.member))
  if (!best || !meta) return
  // The replay shows the first half of each sector, so it cannot be copied to a portal.
  const path = [1, 2, 3].flatMap(floor => {
    const walk = meta.path.filter(spot => Math.floor(spot / 100) === floor)
    return walk.slice(0, Math.ceil(walk.length / 2))
  })
  return {name: best.member, avatar: meta.avatar, path}
}

/** One-per-day actions (`extra` narrows one to a single duel). */
export type Once = 'shared' | 'pinned' | 'challenge' | 'duelwon'

function onceKey(kind: Once, userId: string, extra = ''): string {
  return `${kind}:4:${postDate()}:${extra}:${userId}`
}

export async function dbHasDone(
  kind: Once,
  userId: string,
  extra = '',
): Promise<boolean> {
  return !!(await redis.get(onceKey(kind, userId, extra)))
}

/** True only for the first caller. */
export async function dbClaim(
  kind: Once,
  userId: string,
  extra = '',
): Promise<boolean> {
  const tx = await redis.watch(onceKey(kind, userId, extra))
  if (await dbHasDone(kind, userId, extra)) {
    await tx.unwatch()
    return false
  }
  await tx.multi()
  await tx.set(onceKey(kind, userId, extra), '1', {
    expiration: expiry('daily'),
  })
  return !!(await tx.exec())?.length
}

export async function dbRelease(
  kind: Once,
  userId: string,
  extra = '',
): Promise<void> {
  await redis.del(onceKey(kind, userId, extra))
}

/** Remembers that today already has a post, so only one is made automatically. */
export async function dbHasDailyPost(): Promise<boolean> {
  return !!(await redis.get(`post:${today()}`))
}

export async function dbSetDailyPost(postId: string): Promise<void> {
  await redis.set(`post:${today()}`, postId, {expiration: expiry('daily')})
}

/** Rank (1 = best) and extracted PTS on this day's board, if the player is on it. */
export async function dbRank(
  username: string,
): Promise<{rank: number; loot: number} | undefined> {
  const [own, ascending, size] = await Promise.all([
    redis.zScore(boardKey(), username),
    redis.zRank(boardKey(), username),
    redis.zCard(boardKey()),
  ])
  if (own === undefined || ascending === undefined) return
  return {rank: size - ascending, loot: Math.floor(own / TIME_SLOTS)}
}

/** This post's Boss Duel, with whether entries are still open. */
export async function dbDuelInfo(): Promise<DuelInfo | null> {
  const id = duelId()
  const json = id ? await redis.hGet(duelsKey(), id) : undefined
  if (!json) return null
  const saved = JSON.parse(json) as Omit<DuelInfo, 'open'>
  return {...saved, open: duelWindowOpen(saved.date)}
}

export async function dbCreateDuel(
  duel: Omit<DuelInfo, 'open'>,
): Promise<void> {
  await redis.hSet(duelsKey(), {[duel.id]: JSON.stringify(duel)})
  await redis.expire(duelsKey(), DAY_TTL_S)
}

export async function dbDeleteDuel(id: string): Promise<void> {
  await redis.hDel(duelsKey(), [id])
}

/** Today's post, for the "jump to today's vault" button on closed days. */
export async function dbTodayPost(): Promise<string | null> {
  return (await redis.get(`post:${today()}`)) ?? null
}
