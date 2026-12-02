import {context, redis} from '@devvit/web/server'
import {
  type AvatarId,
  type ChampionRsp,
  CONTRACTS,
  type Contract,
  type Ghosts,
  type Mode,
  type Pin,
  type Run,
  type Score,
  type TrailId,
} from '../shared/api.ts'
import {type Floor, makeFloors, newRun, rollContract} from './game.ts'
import {
  daysBetween,
  endRun,
  newProfile,
  type Stored,
  settle,
} from './profile.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const TTL_MS = {daily: 7 * DAY_MS, practice: 60 * 60 * 1000}
const DAY_TTL_S = TTL_MS.daily / 1000

export type Game = {floors: Floor[]; run: Run}
type Meta = {
  streak: number
  trail: TrailId
  avatar: AvatarId
  path: number[]
}

// Leaderboard score: loot first, then the faster time.
const TIME_SLOTS = 10_000

export function today(): string {
  return new Date().toISOString().slice(0, 10) // UTC
}

/** The day the current post belongs to; posts without one count as today. */
export function postDate(): string {
  const date = context.postData?.date
  return typeof date === 'string' ? date : today()
}

// The version in a key is bumped when the stored shape changes.
function gameKey(mode: Mode, userId: string): string {
  return mode === 'daily'
    ? `run:5:${postDate()}:${userId}`
    : `practice:5:${userId}`
}
const shardsKey = (userId: string): string => `shards:${userId}`
const boardKey = (): string => `lb:${postDate()}`
const metaKey = (): string => `lbmeta:${postDate()}`
const totalKey = (date: string): string => `syndicate_total:${date}`
const pinKey = (floor: number): string => `pins:${postDate()}:${floor}`
const playersKey = (): string => `players:${postDate()}`
const ghostKey = (floor: number): string => `ghost:${postDate()}:${floor}`

function expiry(mode: Mode): Date {
  return new Date(Date.now() + TTL_MS[mode])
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

export async function dbStartGame(mode: Mode, userId: string): Promise<void> {
  const floors = mode === 'daily' ? await dailyFloors() : makeFloors()
  // Daily: the post's date picks the contract. Practice: random.
  const contract =
    mode === 'daily' ? await dbDailyContract() : rollContract(Math.random, 0.5)
  const game: Game = {floors, run: newRun(floors, Date.now(), contract)}
  await redis.set(gameKey(mode, userId), JSON.stringify(game), {
    // A daily run is never overwritten; practice always restarts.
    nx: mode === 'daily',
    expiration: expiry(mode),
  })
}

async function readProfile(userId: string): Promise<Stored> {
  const json = await redis.get(shardsKey(userId))
  return json ? {...newProfile(), ...JSON.parse(json)} : newProfile()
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
  const run = game && change(game)
  if (!game || !run) {
    await tx.unwatch()
    return
  }
  const ended =
    mode === 'daily' &&
    (run.status === 'escaped' || run.status === 'busted') &&
    game.run.status !== run.status
  const profile = ended
    ? endRun(await readProfile(userId), run, postDate())
    : undefined

  await tx.multi()
  await tx.set(key, JSON.stringify({floors: game.floors, run}), {
    expiration: expiry(mode),
  })
  if (profile) await tx.set(shardsKey(userId), JSON.stringify(profile))
  const {username} = context
  if (profile && run.status === 'escaped' && username) {
    const seconds = Math.round(((run.endedAt ?? 0) - run.startedAt) / 1000)
    await tx.zAdd(boardKey(), {
      member: username,
      score:
        run.loot * TIME_SLOTS +
        TIME_SLOTS -
        1 -
        Math.min(seconds, TIME_SLOTS - 1),
    })
    const meta: Meta = {
      streak: profile.streak,
      trail: profile.trail,
      avatar: profile.avatar,
      path: run.path,
    }
    await tx.hSet(metaKey(), {[username]: JSON.stringify(meta)})
    await tx.incrBy(totalKey(postDate()), run.loot)
    for (const k of [boardKey(), metaKey(), totalKey(postDate())]) {
      await tx.expire(k, DAY_TTL_S)
    }
  }
  const done = await tx.exec()
  return done?.length ? {before: game.run, run} : undefined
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
  await tx.set(shardsKey(userId), JSON.stringify(next))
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

/** Leave a footprint, and a scorch mark if a laser was just hit. */
export async function dbLeaveGhost(
  floor: number,
  tile: number,
  trail: TrailId,
  scorched: boolean,
): Promise<void> {
  const key = ghostKey(floor)
  await redis.hSet(key, {
    [`step:${tile}`]: trail,
    ...(scorched && {[`scorch:${tile}`]: '1'}),
  })
  await redis.expire(key, DAY_TTL_S)
}

export async function dbGhosts(floor: number): Promise<Ghosts> {
  const ghosts: Ghosts = {steps: {}, scorched: [], pins: await dbPins(floor)}
  for (const [field, value] of Object.entries(
    await redis.hGetAll(ghostKey(floor)),
  )) {
    const [kind, tile] = field.split(':')
    if (kind === 'scorch') ghosts.scorched.push(Number(tile))
    else ghosts.steps[Number(tile)] = value as TrailId
  }
  return ghosts
}

// shortcut: reads every pin on the floor; use a sorted set if players reach thousands.
async function dbPins(floor: number): Promise<Pin[]> {
  return Object.values(await redis.hGetAll(pinKey(floor)))
    .map(json => JSON.parse(json) as Pin & {at: number})
    .sort((a, b) => b.at - a.at)
    .slice(0, 5)
    .map(({tile, name, message}) => ({tile, name, message}))
}

export async function dbAddPin(floor: number, pin: Pin): Promise<void> {
  await redis.hSet(pinKey(floor), {
    [pin.name]: JSON.stringify({...pin, at: Date.now()}),
  })
  await redis.expire(pinKey(floor), DAY_TTL_S)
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
  return {name: best.member, avatar: meta.avatar, path: meta.path}
}

/** One-per-day actions. */
export type Once = 'shared' | 'pinned'

function onceKey(kind: Once, userId: string): string {
  return `${kind}:4:${postDate()}:${userId}`
}

export async function dbHasDone(kind: Once, userId: string): Promise<boolean> {
  return !!(await redis.get(onceKey(kind, userId)))
}

/** True only for the first caller. */
export async function dbClaim(kind: Once, userId: string): Promise<boolean> {
  const tx = await redis.watch(onceKey(kind, userId))
  if (await dbHasDone(kind, userId)) {
    await tx.unwatch()
    return false
  }
  await tx.multi()
  await tx.set(onceKey(kind, userId), '1', {expiration: expiry('daily')})
  return !!(await tx.exec())?.length
}

export async function dbRelease(kind: Once, userId: string): Promise<void> {
  await redis.del(onceKey(kind, userId))
}

/** Remembers that today already has a post, so only one is made automatically. */
export async function dbHasDailyPost(): Promise<boolean> {
  return !!(await redis.get(`post:${today()}`))
}

export async function dbSetDailyPost(postId: string): Promise<void> {
  await redis.set(`post:${today()}`, postId, {expiration: expiry('daily')})
}
