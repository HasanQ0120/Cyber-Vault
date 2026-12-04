// Adversarial tests: hostile input, random play, and parallel requests.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import type {AddressInfo, Server} from 'node:net'
import {after, before, beforeEach, test} from 'node:test'
import {type Context, reddit, runWithContext} from '@devvit/web/server'
import {Endpoint, type Run, type View} from '../shared/api.ts'
import {
  clearRedis,
  hashes,
  installFakeRedis,
  scores,
  store,
} from '../test/fakeRedis.ts'
import {neighbours, solve} from './game.ts'
import {onReq} from './server.ts'

let server: Server
let serverURL: string
let userId: string | undefined

before(async () => {
  installFakeRedis()
  reddit.submitComment =
    (async () => ({})) as unknown as typeof reddit.submitComment
  server = createServer(async (req, rsp) => {
    const context = {userId, username: userId, postId: 't3_audit'}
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
  userId = 't2_audit'
})

const raw = (endpoint: string, body: string, method = 'POST') =>
  fetch(`${serverURL}/${endpoint}`, {method, body})
const post = (endpoint: Endpoint, body: object) =>
  raw(endpoint, JSON.stringify(body))
const todayUtc = (): string => new Date().toISOString().slice(0, 10)

/** Small seeded generator: the same "random" play every run. */
function rng(seed: number): () => number {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

const POSTS = [
  Endpoint.Start,
  Endpoint.Move,
  Endpoint.Scan,
  Endpoint.Buy,
  Endpoint.CashOut,
  Endpoint.Deeper,
  Endpoint.Skin,
  Endpoint.Share,
  Endpoint.Pin,
]

test('hostile bodies never crash the server', async () => {
  const bodies = [
    '',
    '{broken',
    'null',
    '[]',
    '"x"',
    '123',
    'true',
    '{}',
    '{"mode":null}',
    '{"mode":{}}',
    '{"mode":"daily","to":"38"}',
    '{"mode":"daily","to":null}',
    '{"mode":"daily","to":-1}',
    '{"mode":"daily","to":1e999}',
    '{"mode":"daily","to":[38]}',
    '{"mode":"daily","item":"__proto__"}',
    '{"mode":"daily","item":["scan"]}',
    '{"mode":"daily","skin":{}}',
    '{"mode":"daily","skin":"__proto__"}',
    '{"mode":"daily","skin":"constructor"}',
    '{"tile":"a","message":0}',
    '{"tile":1.5,"message":0}',
    '{"tile":45,"message":-1}',
    '{"tile":45,"message":9e9}',
    '{"__proto__":{"polluted":true}}',
  ]
  await post(Endpoint.Start, {mode: 'daily'})
  for (const endpoint of POSTS) {
    for (const body of bodies) {
      const rsp = await raw(endpoint, body)
      const text = await rsp.text()
      assert.ok(
        rsp.status < 500,
        `${endpoint} ${body} -> ${rsp.status} ${text}`,
      )
    }
  }
  assert.equal(({} as {polluted?: boolean}).polluted, undefined)
  // Still healthy afterwards.
  assert.equal((await fetch(`${serverURL}/${Endpoint.State}`)).status, 200)
})

test('oversized bodies are refused, and a query string does not break routes', async () => {
  const big = await raw(
    Endpoint.Move,
    JSON.stringify({mode: 'daily', pad: 'x'.repeat(40_000)}),
  )
  assert.equal(big.status, 413)
  const query = await fetch(`${serverURL}/${Endpoint.State}?cache=1`)
  assert.equal(query.status, 200)
  assert.equal((await raw('api/state', '', 'POST')).status, 404) // wrong method
  assert.equal((await fetch(`${serverURL}/__proto__`)).status, 404)
})

test('random play: invariants hold and the map never leaks', async () => {
  const random = rng(20261204)
  const pick = <T>(items: T[]): T =>
    items[Math.floor(random() * items.length)] as T
  let extracted = 0
  for (let n = 0; n < 60; n++) {
    userId = `fuzz${n}`
    let rsp = await post(Endpoint.Start, {mode: 'daily'})
    let view = (await rsp.json()) as View
    let ended = false
    for (let step = 0; step < 80 && !ended; step++) {
      const run = view.run as Run
      const near = neighbours(run.pos)
      const kind = pick([
        'move',
        'move',
        'move',
        'move',
        'scan',
        'buy',
        'cash',
        'deeper',
      ])
      const to = random() < 0.85 ? pick(near) : Math.floor(random() * 60) - 5
      rsp =
        kind === 'move'
          ? await post(Endpoint.Move, {mode: 'daily', to})
          : kind === 'scan'
            ? await post(Endpoint.Scan, {mode: 'daily', to})
            : kind === 'buy'
              ? await post(Endpoint.Buy, {
                  mode: 'daily',
                  item: pick(['scan', 'cell', 'shield', 'nope']),
                })
              : kind === 'cash'
                ? await post(Endpoint.CashOut, {mode: 'daily'})
                : await post(Endpoint.Deeper, {mode: 'daily'})
      const text = await rsp.text()
      assert.ok(rsp.status < 500, text)
      // No hidden map in any reply.
      assert.ok(
        !text.includes('lasers') && !text.includes('"floors"'),
        'map leaked',
      )
      if (rsp.status !== 200) continue
      view = JSON.parse(text) as View
      const now = view.run as Run
      assert.ok(now.energy >= 0 && Number.isInteger(now.energy))
      assert.ok(now.loot >= 0 && Number.isInteger(now.loot))
      assert.ok(now.scans >= 0)
      assert.ok(['active', 'door', 'escaped', 'busted'].includes(now.status))
      if (now.status === 'active') assert.ok(now.energy > 0)
      if (now.bust) {
        assert.deepEqual(Object.keys(now.bust).sort(), [
          'distance',
          'dropped',
          'reason',
        ])
      }
      // Other explorers' footprints never sit on a hazard.
      const vault = JSON.parse(store.get(`vault:3:${todayUtc()}`) ?? '[]')
      const hazards: number[] = vault[now.floor - 1]?.lasers ?? []
      for (const tile of Object.keys(view.ghosts.steps)) {
        assert.ok(!hazards.includes(Number(tile)), 'a footprint on a hazard')
      }
      ended = now.status === 'escaped' || now.status === 'busted'
      if (now.status === 'escaped') extracted++
    }
    // A finished run is frozen.
    if (ended) {
      for (const [endpoint, body] of [
        [Endpoint.Move, {mode: 'daily', to: view.run?.pos}],
        [Endpoint.Scan, {mode: 'daily', to: 0}],
        [Endpoint.Buy, {mode: 'daily', item: 'scan'}],
        [Endpoint.CashOut, {mode: 'daily'}],
        [Endpoint.Deeper, {mode: 'daily'}],
      ] as const) {
        assert.equal((await post(endpoint, body)).status, 409, endpoint)
      }
    }
  }
  const board = [...scores].find(([key]) => key.startsWith('lb:'))?.[1]
  assert.equal(board?.size ?? 0, extracted) // exactly one entry per extraction
})

test('parallel cash-outs: one wins, and a player takes only one Pioneer slot', async () => {
  await post(Endpoint.Start, {mode: 'daily'})
  for (const [key, json] of store) {
    if (!key.startsWith('run:')) continue
    const game = JSON.parse(json)
    Object.assign(game.run, {status: 'door', loot: 1000})
    store.set(key, JSON.stringify(game))
  }
  const replies = await Promise.all(
    Array.from({length: 12}, () => post(Endpoint.CashOut, {mode: 'daily'})),
  )
  assert.equal(replies.filter(rsp => rsp.status === 200).length, 1)
  const slots = hashes.get(`pioneers:${todayUtc()}`)
  assert.equal(slots?.size, 1) // twelve attempts did not burn twelve slots
})

test('parallel moves cannot spend one position twice', async () => {
  await post(Endpoint.Start, {mode: 'daily'})
  const replies = await Promise.all(
    [38, 44, 46, 38, 44, 46].map(to =>
      post(Endpoint.Move, {mode: 'daily', to}),
    ),
  )
  const won = replies.filter(rsp => rsp.status === 200).length
  const state = (await (
    await fetch(`${serverURL}/${Endpoint.State}`)
  ).json()) as View
  assert.ok(won >= 1)
  // Every accepted move is exactly one step on the recorded path.
  assert.equal((state.run?.path.length ?? 0) - 1, won)
})

test('the promise holds end to end: a solver clears all 3 sectors without a hazard', async () => {
  for (let n = 0; n < 25; n++) {
    userId = `solver${n}`
    const started = await post(Endpoint.Start, {mode: 'daily'})
    const floors = JSON.parse(store.get(`vault:3:${todayUtc()}`) ?? '[]')
    let view = (await started.json()) as View
    for (let sector = 0; sector < 3; sector++) {
      const route = solve(floors[sector])
      assert.ok(route, `sector ${sector + 1} has a route`)
      for (const action of route) {
        // A Data Node pulse may already have answered this scan.
        if ('scan' in action && action.scan in (view.run?.scanned ?? {}))
          continue
        const rsp =
          'move' in action
            ? await post(Endpoint.Move, {mode: 'daily', to: action.move})
            : await post(Endpoint.Scan, {mode: 'daily', to: action.scan})
        assert.equal(rsp.status, 200, JSON.stringify(action))
        view = (await rsp.json()) as View
      }
      assert.equal(
        view.run?.status,
        'door',
        `sector ${sector + 1} reaches the gate`,
      )
      assert.ok(!view.run?.log.includes('🔥'), 'no hazard was hit')
      const next =
        sector < 2
          ? await post(Endpoint.Deeper, {mode: 'daily'})
          : await post(Endpoint.CashOut, {mode: 'daily'})
      assert.equal(next.status, 200)
      view = (await next.json()) as View
      // Energy carried into the next sector always covers the 8-move route.
      if (sector < 2) assert.ok((view.run?.energy ?? 0) >= 8)
    }
    assert.equal(view.run?.status, 'escaped')
  }
})
