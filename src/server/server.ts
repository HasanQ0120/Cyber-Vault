import {once} from 'node:events'
import type {IncomingMessage, ServerResponse} from 'node:http'
import {context, reddit} from '@devvit/web/server'
import type {
  PartialJsonValue,
  T3,
  TriggerResponse,
  UiResponse,
} from '@devvit/web/shared'
import {
  type BuyReq,
  type ChallengeRsp,
  type ChampionRsp,
  type CrownRank,
  Endpoint,
  EndpointMethod,
  type ErrorRsp,
  type LeaderboardRsp,
  type Mode,
  type ModeReq,
  type MoveReq,
  PIN_MESSAGES,
  type PinReq,
  type Run,
  type ShareRsp,
  type SkinReq,
  type StatsRsp,
  type View,
} from '../shared/api.ts'
import {
  dbAddPin,
  dbChampion,
  dbClaim,
  dbCountPlayer,
  dbCreateDuel,
  dbDailyContract,
  dbDeleteDuel,
  dbDuelInfo,
  dbGetGame,
  dbGetProfile,
  dbGhosts,
  dbHasDailyPost,
  dbHasDone,
  dbPioneersLeft,
  dbPlayerCount,
  dbRank,
  dbRelease,
  dbRival,
  dbSetDailyPost,
  dbStartGame,
  dbSyndicateTotal,
  dbTodayPost,
  dbTopScores,
  dbUpdateProfile,
  dbUpdateRun,
  duelId,
  type Game,
  postDate,
  today,
} from './db.ts'
import {buy, cashOut, duelWindowOpen, goDeeper, move, scan} from './game.ts'
import {
  duelLog,
  expeditionLog,
  newProfile,
  publicProfile,
  useSkin,
} from './profile.ts'

type AnyRsp =
  | View
  | LeaderboardRsp
  | ChampionRsp
  | ShareRsp
  | ChallengeRsp
  | StatsRsp
  | UiResponse
  | TriggerResponse
  | ErrorRsp

/** A request the client got wrong: answered with its status, not a 500. */
class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const MAX_BODY = 16 * 1024

export async function onReq(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  try {
    await route(reqMsg, rspMsg)
  } catch (err) {
    if (err instanceof HttpError) {
      const {status} = err
      writeJson<ErrorRsp>(status, {error: err.message, status}, rspMsg)
      return
    }
    const msg = `server error; ${err instanceof Error ? err.stack : err}`
    console.error(msg)
    writeJson<ErrorRsp>(500, {error: 'server error', status: 500}, rspMsg)
  }
}

async function route(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  // Ignore any query string, and never look up inherited names.
  const path = new URL(reqMsg.url ?? '/', 'http://app').pathname.slice(1)
  const endpoint = path as Endpoint
  const method = Object.hasOwn(EndpointMethod, path)
    ? EndpointMethod[endpoint]
    : undefined

  let rsp: AnyRsp
  if (method !== reqMsg.method) {
    rsp = {error: 'not found', status: 404}
  } else {
    switch (endpoint) {
      case Endpoint.State:
        rsp = await view('daily')
        break
      case Endpoint.Start:
        rsp = await routeStart(await readJson<ModeReq>(reqMsg))
        break
      case Endpoint.Move: {
        const req = await readJson<MoveReq>(reqMsg)
        rsp = await routeChange(req, game =>
          move(game.run, game.floors, req.to, Date.now()),
        )
        break
      }
      case Endpoint.Scan: {
        const req = await readJson<MoveReq>(reqMsg)
        rsp = await routeChange(req, game =>
          scan(game.run, game.floors, req.to),
        )
        break
      }
      case Endpoint.Buy: {
        const req = await readJson<BuyReq>(reqMsg)
        rsp = await routeChange(req, game => buy(game.run, req.item))
        break
      }
      case Endpoint.CashOut:
        rsp = await routeChange(await readJson<ModeReq>(reqMsg), game =>
          cashOut(game.run, Date.now()),
        )
        break
      case Endpoint.Deeper:
        rsp = await routeChange(await readJson<ModeReq>(reqMsg), game =>
          goDeeper(game.run, game.floors),
        )
        break
      case Endpoint.Skin:
        rsp = await routeSkin(await readJson<SkinReq>(reqMsg))
        break
      case Endpoint.Share:
        rsp = await routeShare(await readJson<Partial<ModeReq>>(reqMsg))
        break
      case Endpoint.Challenge:
        rsp = await routeChallenge()
        break
      case Endpoint.Leaderboard:
        rsp = {
          date: postDate(),
          top: await dbTopScores(),
          you: context.username ?? null,
        }
        break
      case Endpoint.Champion:
        rsp = await routeChampion()
        break
      case Endpoint.Pin:
        rsp = await routePin(await readJson<PinReq>(reqMsg))
        break
      case Endpoint.Stats:
        rsp = {
          date: postDate(),
          players: await dbPlayerCount(),
          topLoot: (await dbTopScores())[0]?.loot ?? 0,
          contract: await dbDailyContract(),
          pioneersLeft: await dbPioneersLeft(),
          duel: await dbDuelInfo(),
          todayPost: postDate() === today() ? null : await dbTodayPost(),
        }
        break
      case Endpoint.OnDailyVault:
      case Endpoint.OnAppInstall:
        rsp = await routeDailyPost()
        break
      case Endpoint.OnMenuNewPost:
        rsp = await routeMenuNewPost()
        break
      default:
        endpoint satisfies never
        rsp = {error: 'not found', status: 404}
        break
    }
  }

  writeJson<PartialJsonValue>('status' in rsp ? rsp.status : 200, rsp, rspMsg)
}

const LOGIN: ErrorRsp = {error: 'log in to play', status: 401}
const BAD_MODE: ErrorRsp = {error: 'bad request', status: 400}
const REFUSED: ErrorRsp = {error: 'not allowed', status: 409}

function isMode(mode: unknown): mode is Mode {
  // A duel run only exists on a Boss Duel post.
  if (mode === 'duel') return duelId() !== undefined
  return mode === 'daily' || mode === 'practice'
}

function isOver(run: Run | undefined): run is Run {
  return run?.status === 'escaped' || run?.status === 'busted'
}

/** Top-3 extractors may challenge the subreddit, once a day until 23:45 UTC. */
async function challengeFor(
  userId: string,
  standing: {rank: number} | undefined,
): Promise<{rank: number} | null> {
  if (!standing || standing.rank > 3) return null
  if (!duelWindowOpen(postDate()) || (await dbHasDone('challenge', userId))) {
    return null
  }
  return {rank: standing.rank}
}

/** Everything the client draws. Never includes the floors. */
async function view(mode: Mode): Promise<View> {
  const {userId, username} = context
  const daily = mode === 'daily'
  const duel = mode === 'duel'
  // Independent reads go out together: this runs on every tap.
  const [game, profile, syndicate, pioneersLeft, shared, pinned, info, today_] =
    await Promise.all([
      userId ? dbGetGame(mode, userId) : undefined,
      userId ? dbGetProfile(userId) : newProfile(),
      dbSyndicateTotal(postDate()),
      dbPioneersLeft(),
      userId
        ? duel
          ? dbHasDone('duelwon', userId, duelId())
          : dbHasDone('shared', userId)
        : false,
      userId ? dbHasDone('pinned', userId) : true,
      dbDuelInfo(),
      postDate() === today() ? null : dbTodayPost(),
    ])
  const run = game?.run
  const extracted = run?.status === 'escaped' && !!username
  const [ghosts, rival, standing] = await Promise.all([
    daily && run && userId
      ? dbGhosts(userId, run.floor)
      : {steps: {}, zones: [], pins: []},
    daily && extracted && username ? dbRival(username) : null,
    // Where you stand on today's board, for the crown and the challenge.
    (daily || duel) && extracted && username ? dbRank(username) : undefined,
  ])
  const challenge =
    daily && userId ? await challengeFor(userId, standing) : null
  return {
    loggedIn: !!userId,
    open: postDate() === today(),
    run: run ?? null,
    ghosts,
    syndicate,
    profile: publicProfile(profile, today()),
    rival,
    pioneersLeft,
    shared,
    canPin: !!userId && daily && run?.status === 'escaped' && !pinned,
    duel: info,
    challenge,
    todayPost: today_,
    username: username ?? null,
    crown:
      standing && standing.rank <= 3
        ? {rank: standing.rank as CrownRank}
        : null,
  }
}

async function routeStart({mode}: ModeReq): Promise<View | ErrorRsp> {
  const {userId, username} = context
  if (!userId) return LOGIN
  if (!isMode(mode)) return BAD_MODE
  if (mode === 'practice') {
    if (!isOver((await dbGetGame('daily', userId))?.run)) {
      return {error: 'finish today’s expedition first', status: 403}
    }
  } else if (mode === 'duel') {
    const info = await dbDuelInfo()
    if (!info) return {error: 'no duel here', status: 403}
    // Playing your own challenge on a fresh board would re-roll your score.
    if (info.challenger === username) {
      return {error: 'you set this challenge', status: 403}
    }
    // A duel already started may be finished after the cutoff.
    if (!info.open && !(await dbGetGame('duel', userId))) {
      return {error: 'this duel has ended', status: 403}
    }
  } else if (postDate() !== today() && !(await dbGetGame(mode, userId))) {
    // A run already started may be resumed after the day ends.
    return {error: 'this expedition is closed', status: 403}
  }
  await dbStartGame(mode, userId)
  if (mode === 'daily') await dbCountPlayer(userId)
  return view(mode)
}

async function routeChange(
  {mode}: ModeReq,
  change: (game: Game) => Run | undefined,
): Promise<View | ErrorRsp> {
  const {userId} = context
  if (!userId) return LOGIN
  if (!isMode(mode)) return BAD_MODE
  const done = await dbUpdateRun(mode, userId, change)
  if (!done) return REFUSED
  return view(mode)
}

async function routeSkin({mode, skin}: SkinReq): Promise<View | ErrorRsp> {
  const {userId} = context
  if (!userId) return LOGIN
  if (!isMode(mode)) return BAD_MODE
  const saved = await dbUpdateProfile(userId, p => useSkin(p, skin))
  return saved ? view(mode) : REFUSED
}

/** Post the daily log, or the [DUEL WON] note, as the player. Built here, not sent in. */
async function routeShare({
  mode,
}: Partial<ModeReq>): Promise<ShareRsp | ErrorRsp> {
  const {userId, username, postId} = context
  if (!userId || !username || !postId) return LOGIN
  if (mode === 'duel' && isMode(mode))
    return shareDuel(userId, username, postId)
  const run = (await dbGetGame('daily', userId))?.run
  if (!isOver(run)) {
    return {error: 'finish today’s expedition first', status: 409}
  }
  if (!(await dbClaim('shared', userId))) {
    return {error: 'already posted today', status: 409}
  }
  try {
    const {streak} = publicProfile(await dbGetProfile(userId), today())
    await reddit.submitComment({
      id: postId,
      text: expeditionLog(
        run,
        username,
        postDate(),
        streak,
        (await dbRank(username))?.rank,
      ),
      runAs: 'USER',
    })
  } catch (err) {
    await dbRelease('shared', userId) // let the player retry
    throw err
  }
  return {shared: true}
}

async function shareDuel(
  userId: string,
  username: string,
  postId: T3,
): Promise<ShareRsp | ErrorRsp> {
  const [info, game, id] = [
    await dbDuelInfo(),
    await dbGetGame('duel', userId),
    duelId(),
  ]
  if (!info || !id || game?.run.duel?.kind !== 'won') {
    return {error: 'only duel winners can post this', status: 409}
  }
  if (!(await dbClaim('duelwon', userId, id))) {
    return {error: 'already posted for this duel', status: 409}
  }
  try {
    await reddit.submitComment({
      id: postId,
      text: duelLog(game.run, username, info, (await dbRank(username))?.rank),
      runAs: 'USER',
    })
  } catch (err) {
    await dbRelease('duelwon', userId, id)
    throw err
  }
  return {shared: true}
}

/** A Top-3 extractor opens a Boss Duel post: one per player per UTC day. */
async function routeChallenge(): Promise<ChallengeRsp | ErrorRsp> {
  const {userId, username} = context
  if (!userId || !username) return LOGIN
  if (!duelWindowOpen(postDate())) {
    return {error: 'challenges are closed for today', status: 403}
  }
  const run = (await dbGetGame('daily', userId))?.run
  if (run?.status !== 'escaped') {
    return {error: 'extract today’s data first', status: 409}
  }
  const standing = await dbRank(username)
  if (!standing || standing.rank > 3) {
    return {error: 'only the top 3 can challenge', status: 403}
  }
  if (!(await dbClaim('challenge', userId))) {
    return {error: 'already challenged today', status: 409}
  }
  const id = `${postDate()}:${username}`
  try {
    await dbCreateDuel({
      id,
      date: postDate(),
      challenger: username,
      rank: standing.rank,
      target: standing.loot,
      avatar: (await dbGetProfile(userId)).avatar,
    })
    const target = standing.loot.toLocaleString('en-US')
    const post = await reddit.submitCustomPost({
      title: `[BOSS DUEL] #${standing.rank} u/${username} holds ${target} PTS — Step up to claim the crown!`,
      postData: {date: postDate(), duelId: id},
    })
    return {post: post.id}
  } catch (err) {
    await dbDeleteDuel(id)
    await dbRelease('challenge', userId)
    throw err
  }
}

/** An escaped player marks one tile they walked on, for later players. */
async function routePin({tile, message}: PinReq): Promise<View | ErrorRsp> {
  const {userId, username} = context
  if (!userId || !username) return LOGIN
  const run = (await dbGetGame('daily', userId))?.run
  if (
    run?.status !== 'escaped' ||
    !Number.isInteger(tile) ||
    !run.seen[tile] ||
    !Number.isInteger(message) ||
    !PIN_MESSAGES[message] ||
    !(await dbClaim('pinned', userId))
  ) {
    return REFUSED
  }
  await dbAddPin(run.floor, {tile, message, name: username})
  return view('daily')
}

/** The best path is a spoiler: only for players whose own run is over. */
async function routeChampion(): Promise<ChampionRsp | ErrorRsp> {
  const {userId} = context
  if (!userId) return LOGIN
  if (!isOver((await dbGetGame('daily', userId))?.run)) {
    return {error: 'finish today’s expedition first', status: 403}
  }
  return (
    (await dbChampion()) ?? {error: 'nobody has extracted yet', status: 404}
  )
}

async function routeMenuNewPost(): Promise<UiResponse> {
  const post = await submitVaultPost()
  return {
    showToast: {text: `Post ${post.id} created.`, appearance: 'success'},
    navigateTo: post.url,
  }
}

/** Scheduler and install: at most one automatic post per day. */
async function routeDailyPost(): Promise<TriggerResponse> {
  if (!(await dbHasDailyPost())) await submitVaultPost()
  return {}
}

async function submitVaultPost(): ReturnType<typeof reddit.submitCustomPost> {
  const date = today()
  const post = await reddit.submitCustomPost({
    title: 'Cyber Vault', // the date is on the card; a longer title is cut off in the header
    postData: {date},
  })
  await dbSetDailyPost(post.id)
  return post
}

/** The body must be a small JSON object; anything else is a 400 or 413. */
async function readJson<T extends object>(reqMsg: IncomingMessage): Promise<T> {
  const chunks: Uint8Array[] = []
  let size = 0
  reqMsg.on('data', chunk => {
    size += chunk.length
    if (size <= MAX_BODY) chunks.push(chunk)
  })
  await once(reqMsg, 'end')
  if (size > MAX_BODY) throw new HttpError(413, 'request too large')
  let json: unknown
  try {
    json = JSON.parse(`${Buffer.concat(chunks)}`)
  } catch {
    throw new HttpError(400, 'bad request')
  }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    throw new HttpError(400, 'bad request')
  }
  return json as T
}

function writeJson<T extends PartialJsonValue>(
  status: number,
  json: Readonly<T>,
  rsp: ServerResponse,
): void {
  const body = JSON.stringify(json)
  const len = Buffer.byteLength(body)
  rsp.writeHead(status, {
    'Content-Length': len,
    'Content-Type': 'application/json',
  })
  rsp.end(body)
}
