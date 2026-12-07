import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import type {AddressInfo, Server} from 'node:net'
import {after, before, beforeEach, test} from 'node:test'
import {type Context, reddit, runWithContext} from '@devvit/web/server'
import {
  type ChampionRsp,
  Endpoint,
  type LeaderboardRsp,
  type StatsRsp,
  type View,
} from '../shared/api.ts'
import {
  clearRedis,
  hashes,
  installFakeRedis,
  scores,
  store,
} from '../test/fakeRedis.ts'
import {onReq} from './server.ts'

let server: Server
let serverURL: string
let userId: string | undefined
let date: string | undefined

before(async () => {
  installFakeRedis()
  server = createServer(async (req, rsp) => {
    const context = {
      userId,
      username: userId,
      postId: 't3_test',
      postData: date && {date},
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
  // All 100 slots taken, unless a test resets them.
  hashes.set(
    `pioneers:${todayUtc()}`,
    new Map(Array.from({length: 100}, (_, n) => [`taken${n}`, `${n + 1}`])),
  )
  userId = 't2_123'
  date = undefined
})

function post(endpoint: Endpoint, body: object): Promise<Response> {
  return fetch(`${serverURL}/${endpoint}`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
}

test('daily run starts once and never leaks the map', async () => {
  const first = await (await post(Endpoint.Start, {mode: 'daily'})).text()
  assert.ok(!first.includes('lasers') && !first.includes('floors'))
  await post(Endpoint.Move, {mode: 'daily', to: 38})
  const again = (await (
    await post(Endpoint.Start, {mode: 'daily'})
  ).json()) as View
  assert.equal(again.run?.pos, 38)
})

test('players share one vault', async () => {
  await post(Endpoint.Start, {mode: 'daily'})
  userId = 't2_456'
  await post(Endpoint.Start, {mode: 'daily'})
  const floors = [...store]
    .filter(([key]) => key.startsWith('run:'))
    .map(([, json]) => JSON.stringify(JSON.parse(json).floors))
  assert.equal(floors.length, 2)
  assert.equal(floors[0], floors[1])
})

test('illegal move is refused', async () => {
  await post(Endpoint.Start, {mode: 'daily'})
  const rsp = await post(Endpoint.Move, {mode: 'daily', to: 0})
  assert.equal(rsp.status, 409)
})

test('practice only after the daily run ends', async () => {
  await post(Endpoint.Start, {mode: 'daily'})
  assert.equal((await post(Endpoint.Start, {mode: 'practice'})).status, 403)
  for (const [key, json] of store) {
    if (!key.startsWith('run:')) continue
    const game = JSON.parse(json)
    game.run.status = 'busted'
    store.set(key, JSON.stringify(game))
  }
  assert.equal((await post(Endpoint.Start, {mode: 'practice'})).status, 200)
})

test('logged out cannot play', async () => {
  userId = undefined
  assert.equal((await post(Endpoint.Start, {mode: 'daily'})).status, 401)
  const rsp = await fetch(`${serverURL}/${Endpoint.State}`)
  const view = (await rsp.json()) as View
  assert.deepEqual([view.loggedIn, view.run], [false, null])
})

/** Put the player at an open door, then cash out. */
async function cashOutAs(user: string, loot: number): Promise<void> {
  userId = user
  await post(Endpoint.Start, {mode: 'daily'})
  for (const [key, json] of store) {
    if (!key.startsWith('run:') || !key.endsWith(user)) continue
    const game = JSON.parse(json)
    Object.assign(game.run, {status: 'door', loot})
    store.set(key, JSON.stringify(game))
  }
  assert.equal((await post(Endpoint.CashOut, {mode: 'daily'})).status, 200)
}

test('leaderboard ranks escapes by loot', async () => {
  await cashOutAs('poor', 2000)
  await cashOutAs('rich', 5500)
  const rsp = await fetch(`${serverURL}/${Endpoint.Leaderboard}`)
  const {top, you} = (await rsp.json()) as LeaderboardRsp
  assert.equal(you, 'rich') // the viewer, so the client can highlight them
  assert.equal(top[0]?.avatar, 'rookie')
  assert.equal(top[0]?.card, 'grid')
  assert.deepEqual(
    top.map(s => [s.name, s.loot, s.seconds]),
    [
      ['rich', 5500, 0],
      ['poor', 2000, 0],
    ],
  )
})

test('an old post accepts no new run', async () => {
  date = '2000-01-01'
  assert.equal((await post(Endpoint.Start, {mode: 'daily'})).status, 403)
})

async function state(user: string): Promise<View> {
  userId = user
  const rsp = await fetch(`${serverURL}/${Endpoint.State}`)
  return (await rsp.json()) as View
}

test('extracting awards shards, names a rival and fills the goal', async () => {
  await cashOutAs('rich', 5500)
  await cashOutAs('poor', 5000)
  const poor = await state('poor')
  assert.equal(poor.profile.shards, 700)
  assert.equal(poor.profile.streak, 1)
  assert.equal(poor.syndicate, 10_500)
  assert.equal(poor.rival, 'You are #2: just 500 PTS behind u/rich.')
})

test('cracking the goal pays earlier escapers their bonus once', async () => {
  await cashOutAs('early', 4000)
  await cashOutAs('whale', 60_000)
  assert.equal((await state('early')).profile.shards, 750)
  assert.equal((await state('early')).profile.shards, 750)
})

test('gear needs Tech Shards', async () => {
  await cashOutAs('buyer', 10_000) // 1,200 shards
  const buy = (skin: string) => post(Endpoint.Skin, {mode: 'daily', skin})
  assert.equal((await buy('cipher')).status, 409)
  assert.equal((await buy('emerald')).status, 200)
  assert.equal((await buy('emerald')).status, 200) // wearing it again is free
  const {profile} = await state('buyer')
  assert.deepEqual([profile.shards, profile.trail], [700, 'emerald'])
})

/** The player walks the given tiles, then extracts. */
async function walkAndExtract(
  user: string,
  tiles: number[],
  hits: number[] = [],
) {
  userId = user
  await post(Endpoint.Start, {mode: 'daily'})
  for (const [key, json] of store) {
    if (!key.startsWith('run:') || !key.endsWith(user)) continue
    const game = JSON.parse(json)
    Object.assign(game.run, {
      status: 'door',
      path: tiles.map(tile => 100 + tile),
      seen: Object.fromEntries(
        tiles.map(tile => [tile, {tile: 'safe', near: 0}]),
      ),
      hits: hits.map(tile => 100 + tile),
    })
    store.set(key, JSON.stringify(game))
  }
  await post(Endpoint.CashOut, {mode: 'daily'})
}

test('a ghost is the first half of one finished route, without hazard tiles', async () => {
  await walkAndExtract('first', [45, 38, 31, 24], [24])
  userId = 'second'
  const rsp = await post(Endpoint.Start, {mode: 'daily'})
  const {ghosts} = (await rsp.json()) as View
  assert.deepEqual(
    Object.keys(ghosts.steps)
      .map(Number)
      .sort((a, b) => a - b),
    [38, 45], // 31 is in the second half of the walk
  )
  assert.equal(ghosts.steps[38], 'cyan')
  assert.equal(ghosts.zones.length, 1) // the hit, as a fuzzy zone only
  assert.ok(!JSON.stringify(ghosts).includes('"24"')) // the hazard square is not sent
})

test('the champion replay shows only the first half of the route', async () => {
  await walkAndExtract('best', [45, 38, 31, 24])
  const rsp = await fetch(`${serverURL}/${Endpoint.Champion}`)
  assert.deepEqual(((await rsp.json()) as ChampionRsp).path, [145, 138])
})

test('a player keeps the same ghost for the whole sector', async () => {
  await walkAndExtract('a', [45, 38])
  await walkAndExtract('b', [45, 37])
  userId = 'viewer'
  const first = (await (
    await post(Endpoint.Start, {mode: 'daily'})
  ).json()) as View
  for (let n = 0; n < 5; n++) {
    const again = await fetch(`${serverURL}/${Endpoint.State}`)
    assert.deepEqual(((await again.json()) as View).ghosts, first.ghosts)
  }
})

test('the ghost pool keeps only the newest 25 routes', async () => {
  for (let n = 0; n < 30; n++) await walkAndExtract(`g${n}`, [45, 38])
  const pool = [...scores].find(([key]) => key.startsWith('ghostpool:'))
  assert.equal(pool?.[1].size, 25)
})

test('hazard markers become danger zones; only the newest 15 markers stay', async () => {
  await walkAndExtract('warner', [45, 38])
  await post(Endpoint.Pin, {tile: 38, message: 0})
  for (let n = 0; n < 16; n++) {
    await walkAndExtract(`m${n}`, [45, 38])
    await post(Endpoint.Pin, {tile: 38, message: 1})
  }
  userId = 'viewer'
  const rsp = await post(Endpoint.Start, {mode: 'daily'})
  const {ghosts} = (await rsp.json()) as View
  assert.equal(ghosts.pins.length, 15)
  assert.equal(
    ghosts.pins.some(pin => pin.name === 'warner'),
    false,
  ) // pushed out
})

test('a hazard marker is sent as a zone centre', async () => {
  await walkAndExtract('warner', [45, 38])
  await post(Endpoint.Pin, {tile: 38, message: 0})
  userId = 'viewer'
  const rsp = await post(Endpoint.Start, {mode: 'daily'})
  assert.ok(((await rsp.json()) as View).ghosts.zones.includes(38))
})

test('the first 100 extractions get +15%, the 101st does not', async () => {
  hashes.delete(`pioneers:${todayUtc()}`)
  for (let n = 0; n < 101; n++) await cashOutAs(`p${n}`, 1000)
  assert.equal((await state('p0')).run?.loot, 1150)
  assert.equal((await state('p0')).run?.pioneer, true)
  assert.equal((await state('p99')).run?.loot, 1150)
  assert.equal((await state('p100')).run?.loot, 1000)
  assert.equal((await state('p100')).run?.pioneer, undefined)
  assert.equal((await state('p100')).pioneersLeft, 0)
})

test('champion path is hidden until your own run is over', async () => {
  await cashOutAs('best', 9000)
  userId = 'late'
  await post(Endpoint.Start, {mode: 'daily'})
  const champion = () => fetch(`${serverURL}/${Endpoint.Champion}`)
  assert.equal((await champion()).status, 403)
  userId = 'best'
  assert.equal((await champion()).status, 200)
})

test('one marker per escape, on a walked tile, with a preset phrase', async () => {
  const pin = (tile: number, message: number) =>
    post(Endpoint.Pin, {tile, message})
  await post(Endpoint.Start, {mode: 'daily'})
  assert.equal((await pin(45, 0)).status, 409) // not escaped yet
  await cashOutAs('winner', 2000)
  assert.equal((await pin(0, 0)).status, 409) // never walked there
  assert.equal((await pin(45, 99)).status, 409)
  assert.equal((await pin(45, 1)).status, 200)
  assert.equal((await pin(45, 2)).status, 409)
  userId = 'next'
  const rsp = await post(Endpoint.Start, {mode: 'daily'})
  assert.deepEqual(((await rsp.json()) as View).ghosts.pins, [
    {tile: 45, message: 1, name: 'winner'},
  ])
})

test('stats count each player once', async () => {
  await post(Endpoint.Start, {mode: 'daily'})
  await post(Endpoint.Start, {mode: 'daily'})
  await cashOutAs('second', 3000)
  const rsp = await fetch(`${serverURL}/${Endpoint.Stats}`)
  const stats = (await rsp.json()) as StatsRsp
  assert.deepEqual([stats.players, stats.topLoot], [2, 3000])
})

const todayUtc = (): string => new Date().toISOString().slice(0, 10)

test('the day contract is rolled once and saved for everyone', async () => {
  const first = await fetch(`${serverURL}/${Endpoint.Stats}`)
  const rolled = ((await first.json()) as StatsRsp).contract
  assert.equal(store.get(`contract:${todayUtc()}`), rolled)
  store.set(`contract:${todayUtc()}`, 'surge') // as if rolled earlier
  userId = 'someone-else'
  const {run} = (await (
    await post(Endpoint.Start, {mode: 'daily'})
  ).json()) as View
  assert.equal(run?.contract, 'surge')
})

test('a damaged saved contract falls back to a plain day', async () => {
  store.set(`contract:${todayUtc()}`, 'nonsense')
  const rsp = await fetch(`${serverURL}/${Endpoint.Stats}`)
  assert.equal(((await rsp.json()) as StatsRsp).contract, 'standard')
})

test('an old post is a plain day and rolls nothing', async () => {
  date = '2000-01-01'
  const rsp = await fetch(`${serverURL}/${Endpoint.Stats}`)
  assert.equal(((await rsp.json()) as StatsRsp).contract, 'standard')
  assert.equal(store.has('contract:2000-01-01'), false)
})

test('a run carries the day contract, and stats announce it', async () => {
  const rsp = await post(Endpoint.Start, {mode: 'daily'})
  const {run} = (await rsp.json()) as View
  const stats = await fetch(`${serverURL}/${Endpoint.Stats}`)
  assert.equal(run?.contract, ((await stats.json()) as StatsRsp).contract)
})

test('the expedition log: only after the run, once, even after a bust', async () => {
  const comments: string[] = []
  reddit.submitComment = (async (options: {text?: string}) => {
    comments.push(options.text ?? '')
  }) as unknown as typeof reddit.submitComment
  const share = () => post(Endpoint.Share, {})
  await post(Endpoint.Start, {mode: 'daily'})
  const early = await share()
  assert.equal(early.status, 409)
  assert.equal(
    ((await early.json()) as {error: string}).error,
    'finish today’s expedition first',
  )
  for (const [key, json] of store) {
    if (!key.startsWith('run:')) continue
    const game = JSON.parse(json)
    Object.assign(game.run, {
      status: 'busted',
      endedAt: game.run.startedAt + 5000,
    })
    store.set(key, JSON.stringify(game))
  }
  assert.equal((await share()).status, 200) // a lost run can be posted too
  assert.match(comments[0] ?? '', /SIGNAL LOST in Sector 1/)
  const again = await share()
  assert.equal(again.status, 409)
  assert.equal(
    ((await again.json()) as {error: string}).error,
    'already posted today',
  )
  assert.equal(comments.length, 1)
})

test('play time ignores long pauses', async () => {
  await post(Endpoint.Start, {mode: 'daily'})
  for (const [key, json] of store) {
    if (!key.startsWith('run:')) continue
    const game = JSON.parse(json)
    game.run.lastAt = Date.now() - 3_600_000 // walked away for an hour
    store.set(key, JSON.stringify(game))
  }
  const rsp = await post(Endpoint.Move, {mode: 'daily', to: 38})
  const {run} = (await rsp.json()) as View
  assert.equal(run?.playMs, 30_000) // capped, not 3,600,000
})

test('the podium: crowns for the top three, a crown on their comment, none below', async () => {
  const comments: string[] = []
  reddit.submitComment = (async (options: {text?: string}) => {
    comments.push(options.text ?? '')
  }) as unknown as typeof reddit.submitComment
  await cashOutAs('a', 9000)
  await cashOutAs('b', 8000)
  await cashOutAs('c', 7000)
  await cashOutAs('d', 6000)
  const crown = async (user: string) => (await state(user)).crown
  assert.deepEqual(await crown('a'), {rank: 1})
  assert.deepEqual(await crown('b'), {rank: 2})
  assert.deepEqual(await crown('c'), {rank: 3})
  assert.equal(await crown('d'), null)
  assert.equal((await state('c')).username, 'c')
  // The crown follows the board: d overtakes everyone.
  await cashOutAs('e', 20_000)
  assert.deepEqual(await crown('e'), {rank: 1})
  assert.deepEqual(await crown('a'), {rank: 2})
  assert.equal(await crown('c'), null) // pushed to 4th
  for (const user of ['b', 'd']) {
    userId = user
    assert.equal((await post(Endpoint.Share, {mode: 'daily'})).status, 200)
  }
  assert.match(comments[0] ?? '', /^👑 #3 Vault Raider • \[Expedition #/) // b is 3rd now
  assert.match(comments[1] ?? '', /^\[Expedition #/) // d is 5th: no crown
})

test('404', async () => {
  assert.equal((await fetch(serverURL)).status, 404)
})
