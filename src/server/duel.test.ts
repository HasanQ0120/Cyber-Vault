// Boss Duels: who may challenge, who may accept, what a run earns, the cutoffs.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import type {AddressInfo, Server} from 'node:net'
import {after, afterEach, before, beforeEach, mock, test} from 'node:test'
import {type Context, reddit, runWithContext} from '@devvit/web/server'
import {Endpoint, type Run, type View} from '../shared/api.ts'
import {
  clearRedis,
  hashes,
  installFakeRedis,
  scores,
  store,
} from '../test/fakeRedis.ts'
import {duelOutcome, duelWindowOpen, makeFloors, newRun} from './game.ts'
import {onReq} from './server.ts'

let server: Server
let serverURL: string
let userId: string
/** The post being viewed: today's post, or a Boss Duel post. */
let postData: {date?: string; duelId?: string} | undefined
const posts: {title: string; postData: unknown}[] = []
const comments: string[] = []

const todayUtc = (): string => new Date().toISOString().slice(0, 10)
const at = (time: string): void =>
  mock.timers.enable({
    apis: ['Date'],
    now: Date.parse(`${todayUtc()}T${time}Z`),
  })

before(async () => {
  installFakeRedis()
  reddit.submitComment = (async (options: {text?: string}) => {
    comments.push(options.text ?? '')
    return {}
  }) as unknown as typeof reddit.submitComment
  reddit.submitCustomPost = (async (options: {
    title: string
    postData: unknown
  }) => {
    posts.push(options)
    return {id: `t3_duel${posts.length}`}
  }) as unknown as typeof reddit.submitCustomPost
  server = createServer(async (req, rsp) => {
    const context = {
      userId,
      username: userId,
      postId: 't3_current',
      postData,
    }
    await runWithContext(context as unknown as Context, () => onReq(req, rsp))
  })
  await new Promise<void>(resolve => {
    server.listen(0, '127.0.0.1', () => resolve())
  })
  serverURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

after(() => void server.close())

beforeEach(() => {
  clearRedis()
  posts.length = 0
  comments.length = 0
  userId = 't2_a'
  postData = undefined
  // Pioneer slots are not what these tests are about.
  hashes.set(
    `pioneers:${todayUtc()}`,
    new Map(Array.from({length: 100}, (_, n) => [`taken${n}`, `${n + 1}`])),
  )
  at('12:00:00')
})
afterEach(() => mock.timers.reset())

const post = (endpoint: Endpoint, body: object = {}) =>
  fetch(`${serverURL}/${endpoint}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
const get = (endpoint: Endpoint) => fetch(`${serverURL}/${endpoint}`)

/** Put the player's run at an open gate with this much loot, then extract. */
async function extractDaily(user: string, loot: number): Promise<void> {
  userId = user
  postData = undefined
  await post(Endpoint.Start, {mode: 'daily'})
  for (const [key, json] of store) {
    if (!key.startsWith('run:') || !key.endsWith(`:${user}`)) continue
    const game = JSON.parse(json)
    Object.assign(game.run, {status: 'door', loot})
    store.set(key, JSON.stringify(game))
  }
  assert.equal((await post(Endpoint.CashOut, {mode: 'daily'})).status, 200)
}

const board = (): Map<string, number> =>
  scores.get(`lb:${todayUtc()}`) ?? new Map<string, number>()
const loot = (user: string): number =>
  Math.floor((board().get(user) ?? 0) / 10_000)

/** The challenger opens a duel; returns its post data. */
async function openDuel(challenger: string, extracted = 10_000) {
  await extractDaily(challenger, extracted)
  userId = challenger
  const rsp = await post(Endpoint.Challenge)
  assert.equal(rsp.status, 200)
  return posts.at(-1)?.postData as {date: string; duelId: string}
}

/** A player on the duel post starts a run and extracts it with this loot. */
async function duelRun(
  user: string,
  duel: {date: string; duelId: string},
  result: number,
): Promise<View> {
  userId = user
  postData = duel
  const started = await post(Endpoint.Start, {mode: 'duel'})
  assert.equal(started.status, 200)
  for (const [key, json] of store) {
    if (!key.startsWith('duelrun:') || !key.endsWith(`:${user}`)) continue
    const game = JSON.parse(json)
    Object.assign(game.run, {status: 'door', loot: result})
    store.set(key, JSON.stringify(game))
  }
  const rsp = await post(Endpoint.CashOut, {mode: 'duel'})
  assert.equal(rsp.status, 200)
  return (await rsp.json()) as View
}

async function duelState(user: string, duel: {date: string; duelId: string}) {
  userId = user
  postData = duel
  const rsp = await post(Endpoint.Start, {mode: 'duel'})
  return {status: rsp.status, view: (await rsp.json()) as View}
}

test('the 23:45 UTC window, and midnight', () => {
  const day = todayUtc()
  const t = (time: string) => new Date(`${day}T${time}Z`)
  assert.equal(duelWindowOpen(day, t('00:00:00')), true)
  assert.equal(duelWindowOpen(day, t('23:44:59')), true)
  assert.equal(duelWindowOpen(day, t('23:45:00')), false)
  assert.equal(duelWindowOpen(day, t('23:59:59')), false)
  const yesterday = new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000)
  assert.equal(
    duelWindowOpen(yesterday.toISOString().slice(0, 10), t('12:00:00')),
    false,
  )
})

test('outcomes: win above the target, close call from 70%, else low', () => {
  const run = (status: Run['status'], loot: number): Run => ({
    ...newRun(makeFloors(), 0),
    status,
    loot,
  })
  assert.deepEqual(duelOutcome(run('escaped', 10_001), 10_000), {
    kind: 'won',
    pct: 100,
    bonus: 500,
  })
  assert.deepEqual(duelOutcome(run('escaped', 10_000), 10_000), {
    kind: 'close',
    pct: 100,
    bonus: 100,
  })
  assert.equal(duelOutcome(run('escaped', 7000), 10_000).kind, 'close')
  assert.equal(duelOutcome(run('escaped', 6999), 10_000).kind, 'low')
  assert.deepEqual(duelOutcome(run('busted', 0), 10_000), {
    kind: 'low',
    pct: 0,
    bonus: 0,
  })
})

test('only a Top-3 extractor can challenge, once a day', async () => {
  // Four extractors: the 4th is not on the podium.
  await extractDaily('a', 9000)
  await extractDaily('b', 8000)
  await extractDaily('c', 7000)
  await extractDaily('d', 6000)
  userId = 'd'
  assert.equal((await post(Endpoint.Challenge)).status, 403)
  userId = 'e' // never played
  assert.equal((await post(Endpoint.Challenge)).status, 409)
  userId = 'a'
  const view = (await (await get(Endpoint.State)).json()) as View
  assert.deepEqual(view.challenge, {rank: 1})
  const rsp = await post(Endpoint.Challenge)
  assert.equal(rsp.status, 200)
  assert.equal(((await rsp.json()) as {post: string}).post, 't3_duel1')
  assert.equal(
    posts[0]?.title,
    '[BOSS DUEL] #1 u/a holds 9,000 PTS — Step up to claim the crown!',
  )
  assert.deepEqual(posts[0]?.postData, {
    date: todayUtc(),
    duelId: `${todayUtc()}:a`,
  })
  // A second challenge the same day is refused, and the button is gone.
  assert.equal((await post(Endpoint.Challenge)).status, 409)
  const after = (await (await get(Endpoint.State)).json()) as View
  assert.equal(after.challenge, null)
  assert.equal(posts.length, 1)
})

test('no challenge from 23:45 UTC', async () => {
  await extractDaily('a', 9000)
  mock.timers.reset()
  at('23:45:00')
  userId = 'a'
  assert.equal((await post(Endpoint.Challenge)).status, 403)
  const view = (await (await get(Endpoint.State)).json()) as View
  assert.equal(view.challenge, null)
  assert.equal(posts.length, 0)
})

test('a failed post leaves no half-made duel, and the player may retry', async () => {
  await extractDaily('a', 9000)
  const real = reddit.submitCustomPost
  reddit.submitCustomPost = (async () => {
    throw Error('reddit is down')
  }) as unknown as typeof reddit.submitCustomPost
  userId = 'a'
  assert.equal((await post(Endpoint.Challenge)).status, 500)
  reddit.submitCustomPost = real
  assert.equal(hashes.get(`duels:${todayUtc()}`)?.size ?? 0, 0)
  assert.equal((await post(Endpoint.Challenge)).status, 200)
})

test('accepting: own board, once per player, never the challenger, not after the cutoff', async () => {
  const duel = await openDuel('a', 10_000)
  // The challenger cannot re-roll their own score on a fresh board.
  assert.equal((await duelState('a', duel)).status, 403)
  // Someone who has not played the daily can still accept.
  const first = await duelState('b', duel)
  assert.equal(first.status, 200)
  assert.equal(first.view.run?.duelId, duel.duelId)
  assert.equal(first.view.duel?.challenger, 'a')
  assert.equal(first.view.duel?.target, 10_000)
  // The same run comes back: one duel run per player.
  const again = await duelState('b', duel)
  assert.deepEqual(again.view.run?.path, first.view.run?.path)
  assert.equal(
    [...store.keys()].filter(key => key.startsWith('duelrun:')).length,
    1,
  )
  // Duel boards are their own seed, shared by that duel's players.
  assert.ok(store.has(`duelvault:1:${duel.duelId}`))
  // After 23:45 a new player is turned away; a running duel may be finished.
  mock.timers.reset()
  at('23:50:00')
  assert.equal((await duelState('c', duel)).status, 403)
  assert.equal((await duelState('b', duel)).status, 200)
})

test('a duel run is not allowed on an ordinary post', async () => {
  userId = 'b'
  postData = undefined
  assert.equal((await post(Endpoint.Start, {mode: 'duel'})).status, 400)
})

test('beating the target: +500 shards, the winner passes, the challenger keeps points', async () => {
  const duel = await openDuel('a', 10_000)
  await extractDaily('b', 9000) // b is on the board below a
  const before = loot('a')
  const view = await duelRun('b', duel, 12_000)
  assert.equal(view.run?.duel?.kind, 'won')
  assert.equal(view.profile.shards, 500 + (Math.round(9000 * 0.1) + 200)) // duel + earlier daily
  assert.equal(loot('b'), 12_000) // overtakes
  assert.equal(loot('a'), before) // the challenger is never lowered
  userId = 'b'
  const lb = (await (await get(Endpoint.Leaderboard)).json()) as {
    top: {name: string}[]
  }
  assert.deepEqual(lb.top.map(s => s.name).slice(0, 2), ['b', 'a'])
})

test('a duel never lowers the winner who already scored higher', async () => {
  const duel = await openDuel('a', 5000)
  await extractDaily('b', 20_000)
  await duelRun('b', duel, 6000) // wins the duel, but 20,000 stands
  assert.equal(loot('b'), 20_000)
})

test('a duel win can put a new name on the board', async () => {
  const duel = await openDuel('a', 5000)
  await duelRun('z', duel, 8000) // never played the daily
  assert.equal(loot('z'), 8000)
  assert.equal(loot('a'), 5000)
})

test('70% earns the courage bonus; below it earns encouragement only', async () => {
  const duel = await openDuel('a', 10_000)
  const close = await duelRun('b', duel, 7500)
  assert.deepEqual(close.run?.duel, {kind: 'close', pct: 75, bonus: 100})
  assert.equal(close.profile.shards, 100)
  assert.equal(loot('b'), 0) // no board change
  const low = await duelRun('c', duel, 6999)
  assert.deepEqual(low.run?.duel, {kind: 'low', pct: 69, bonus: 0})
  assert.equal(low.profile.shards, 0)
})

test('a duel does not touch the streak, the day goal or Pioneer slots', async () => {
  const duel = await openDuel('a', 10_000)
  const totalBefore = store.get(`syndicate_total:${todayUtc()}`)
  const slotsBefore = hashes.get(`pioneers:${todayUtc()}`)?.size
  const view = await duelRun('b', duel, 12_000)
  assert.equal(view.profile.streak, 0)
  assert.equal(store.get(`syndicate_total:${todayUtc()}`), totalBefore)
  assert.equal(hashes.get(`pioneers:${todayUtc()}`)?.size, slotsBefore)
  assert.equal(view.run?.pioneer, undefined)
})

test('[DUEL WON] can be posted once, by winners only', async () => {
  const duel = await openDuel('a', 10_000)
  await duelRun('b', duel, 12_000)
  await duelRun('c', duel, 7500)
  const share = (user: string) => {
    userId = user
    postData = duel
    return post(Endpoint.Share, {mode: 'duel'})
  }
  assert.equal((await share('c')).status, 409) // a close call is not a win
  assert.equal((await share('b')).status, 200)
  assert.match(
    comments[0] ?? '',
    // b now leads the board, so the comment opens with the Apex crown.
    /^👑 #1 Apex Explorer • \[DUEL WON\] u\/b beat u\/a's 10,000 PTS with 12,000 PTS/,
  )
  assert.equal((await share('b')).status, 409) // once per duel
  assert.equal(comments.length, 1)
})

test('after midnight yesterday is final: no board changes, shards still paid', async () => {
  const old = '2000-01-01'
  userId = 'late'
  postData = {date: old}
  const floors = makeFloors()
  const run = {...newRun(floors, 0), status: 'door' as const, loot: 4000}
  store.set(`run:6:${old}:late`, JSON.stringify({floors, run}))
  const rsp = await post(Endpoint.CashOut, {mode: 'daily'})
  assert.equal(rsp.status, 200)
  const view = (await rsp.json()) as View
  assert.equal(view.run?.status, 'escaped')
  assert.equal(view.run?.pioneer, undefined) // no Pioneer slot for a closed day
  assert.equal(scores.get(`lb:${old}`)?.size ?? 0, 0) // standings are final
  assert.ok(view.profile.shards > 0) // the extraction still paid
})

test('a closed post points to today', async () => {
  store.set(`post:${todayUtc()}`, 't3_today')
  userId = 'a'
  postData = {date: '2000-01-01'}
  const view = (await (await get(Endpoint.State)).json()) as View
  assert.equal(view.open, false)
  assert.equal(view.todayPost, 't3_today')
  postData = undefined
  assert.equal(
    ((await (await get(Endpoint.State)).json()) as View).todayPost,
    null,
  )
})

test('the title card carries the duel, and the open/closed state', async () => {
  const duel = await openDuel('a', 10_000)
  userId = 'b'
  postData = duel
  const open = (await (await get(Endpoint.Stats)).json()) as {
    duel: {open: boolean; target: number} | null
  }
  assert.equal(open.duel?.open, true)
  assert.equal(open.duel?.target, 10_000)
  mock.timers.reset()
  at('23:46:00')
  const closed = (await (await get(Endpoint.Stats)).json()) as {
    duel: {open: boolean} | null
  }
  assert.equal(closed.duel?.open, false)
  postData = undefined
  assert.equal(
    ((await (await get(Endpoint.Stats)).json()) as {duel: unknown}).duel,
    null,
  )
})

test('a lost duel run earns nothing and says it fell short', async () => {
  const duel = await openDuel('a', 10_000)
  userId = 'b'
  postData = duel
  await post(Endpoint.Start, {mode: 'duel'})
  for (const [key, json] of store) {
    if (!key.startsWith('duelrun:')) continue
    const game = JSON.parse(json)
    Object.assign(game.run, {energy: 1}) // one step from running dry
    store.set(key, JSON.stringify(game))
  }
  const rsp = await post(Endpoint.Move, {mode: 'duel', to: 38})
  const view = (await rsp.json()) as View
  assert.equal(view.run?.status, 'busted')
  assert.deepEqual(view.run?.duel, {kind: 'low', pct: 0, bonus: 0})
  assert.equal(view.profile.shards, 0)
  assert.equal(loot('b'), 0)
})
