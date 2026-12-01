import {once} from 'node:events'
import type {IncomingMessage, ServerResponse} from 'node:http'
import {context, reddit} from '@devvit/web/server'
import type {
  PartialJsonValue,
  TriggerResponse,
  UiResponse,
} from '@devvit/web/shared'
import {
  type BuyReq,
  type ChampionRsp,
  Endpoint,
  EndpointMethod,
  type ErrorRsp,
  type JoinRsp,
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
  dbGetGame,
  dbGetProfile,
  dbGhosts,
  dbHasDailyPost,
  dbHasDone,
  dbLeaveGhost,
  dbPlayerCount,
  dbRelease,
  dbRival,
  dbSetDailyPost,
  dbStartGame,
  dbSyndicateTotal,
  dbTopScores,
  dbUpdateProfile,
  dbUpdateRun,
  type Game,
  postDate,
  today,
} from './db.ts'
import {buy, cashOut, goDeeper, move, scan} from './game.ts'
import {heistLog, newProfile, publicProfile, useSkin} from './profile.ts'

type AnyRsp =
  | View
  | LeaderboardRsp
  | ChampionRsp
  | ShareRsp
  | JoinRsp
  | StatsRsp
  | UiResponse
  | TriggerResponse
  | ErrorRsp

export async function onReq(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  try {
    await route(reqMsg, rspMsg)
  } catch (err) {
    const msg = `server error; ${err instanceof Error ? err.stack : err}`
    console.error(msg)
    writeJson<ErrorRsp>(500, {error: 'server error', status: 500}, rspMsg)
  }
}

async function route(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  const endpoint = reqMsg.url?.slice(1) as Endpoint
  const method = EndpointMethod[endpoint]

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
        rsp = await routeShare()
        break
      case Endpoint.Leaderboard:
        rsp = {date: postDate(), top: await dbTopScores()}
        break
      case Endpoint.Champion:
        rsp = await routeChampion()
        break
      case Endpoint.Pin:
        rsp = await routePin(await readJson<PinReq>(reqMsg))
        break
      case Endpoint.Join:
        rsp = await routeJoin()
        break
      case Endpoint.Stats:
        rsp = {
          players: await dbPlayerCount(),
          topLoot: (await dbTopScores())[0]?.loot ?? 0,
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
  return mode === 'daily' || mode === 'practice'
}

function isOver(run: Run | undefined): run is Run {
  return run?.status === 'escaped' || run?.status === 'busted'
}

/** Everything the client draws. Never includes the floors. */
async function view(mode: Mode): Promise<View> {
  const {userId, username} = context
  const run = userId ? (await dbGetGame(mode, userId))?.run : undefined
  const daily = mode === 'daily'
  const profile = userId ? await dbGetProfile(userId) : newProfile()
  return {
    loggedIn: !!userId,
    open: postDate() === today(),
    run: run ?? null,
    ghosts:
      daily && run
        ? await dbGhosts(run.floor)
        : {steps: {}, scorched: [], pins: []},
    syndicate: await dbSyndicateTotal(postDate()),
    profile: publicProfile(profile, today()),
    rival:
      daily && run?.status === 'escaped' && username
        ? await dbRival(username)
        : null,
    shared: userId ? await dbHasDone('shared', userId) : false,
    canPin:
      !!userId &&
      daily &&
      run?.status === 'escaped' &&
      !(await dbHasDone('pinned', userId)),
  }
}

async function routeStart({mode}: ModeReq): Promise<View | ErrorRsp> {
  const {userId} = context
  if (!userId) return LOGIN
  if (!isMode(mode)) return BAD_MODE
  if (mode === 'practice') {
    if (!isOver((await dbGetGame('daily', userId))?.run)) {
      return {error: 'finish today’s heist first', status: 403}
    }
  } else if (postDate() !== today() && !(await dbGetGame(mode, userId))) {
    // A run already started may be resumed after the day ends.
    return {error: 'this vault is closed', status: 403}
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
  const {before, run} = done
  // Only a step leaves a mark; practice runs leave none.
  if (
    mode === 'daily' &&
    run.floor === before.floor &&
    run.pos !== before.pos
  ) {
    const hit = !before.seen[run.pos] && run.seen[run.pos]?.tile === 'laser'
    const {trail} = await dbGetProfile(userId)
    // The move is already saved; a lost footprint must not fail it.
    await dbLeaveGhost(run.floor, run.pos, trail, hit).catch(console.error)
  }
  return view(mode)
}

async function routeSkin({mode, skin}: SkinReq): Promise<View | ErrorRsp> {
  const {userId} = context
  if (!userId) return LOGIN
  if (!isMode(mode)) return BAD_MODE
  const saved = await dbUpdateProfile(userId, p => useSkin(p, skin))
  return saved ? view(mode) : REFUSED
}

/** Post the heist log as the player. The text is built here, not sent in. */
async function routeShare(): Promise<ShareRsp | ErrorRsp> {
  const {userId, username, postId} = context
  if (!userId || !username || !postId) return LOGIN
  const run = (await dbGetGame('daily', userId))?.run
  if (!isOver(run) || !(await dbClaim('shared', userId))) return REFUSED
  try {
    const {streak} = publicProfile(await dbGetProfile(userId), today())
    await reddit.submitComment({
      id: postId,
      text: heistLog(run, username, postDate(), streak),
      runAs: 'USER',
    })
  } catch (err) {
    await dbRelease('shared', userId) // let the player retry
    throw err
  }
  return {shared: true}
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

/** Only ever called from the player's own tap on "Join". */
async function routeJoin(): Promise<JoinRsp | ErrorRsp> {
  if (!context.userId) return LOGIN
  await reddit.subscribeToCurrentSubreddit()
  return {joined: true}
}

/** The best path is a spoiler: only for players whose own run is over. */
async function routeChampion(): Promise<ChampionRsp | ErrorRsp> {
  const {userId} = context
  if (!userId) return LOGIN
  if (!isOver((await dbGetGame('daily', userId))?.run)) {
    return {error: 'finish today’s heist first', status: 403}
  }
  return (await dbChampion()) ?? {error: 'nobody has escaped yet', status: 404}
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
    title: `Vault Heist ${date}: crack today’s vault`,
    postData: {date},
  })
  await dbSetDailyPost(post.id)
  return post
}

async function readJson<T>(reqMsg: IncomingMessage): Promise<T> {
  const chunks: Uint8Array[] = []
  reqMsg.on('data', chunk => chunks.push(chunk))
  await once(reqMsg, 'end')
  return JSON.parse(`${Buffer.concat(chunks)}`)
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
