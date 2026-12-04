import assert from 'node:assert/strict'
import {test} from 'node:test'
import {type Run, SKINS, type SkinId} from '../shared/api.ts'
import {makeFloors, newRun} from './game.ts'
import {
  crownPrefix,
  duelLog,
  endRun,
  expeditionLog,
  newProfile,
  publicProfile,
  type Stored,
  settle,
  useSkin,
} from './profile.ts'

const base = newRun(makeFloors(), 0)
const escaped: Run = {...base, status: 'escaped', loot: 1000, playMs: 34_000}
const busted: Run = {...base, status: 'busted'}
const day = (n: number) => `2026-12-${String(n).padStart(2, '0')}`

function escapeDays(count: number): Stored {
  let p = newProfile()
  for (let n = 1; n <= count; n++) p = endRun(p, escaped, day(n))
  return p
}

test('streak counts consecutive days and a bust ends it', () => {
  assert.equal(escapeDays(3).streak, 3)
  assert.equal(endRun(escapeDays(3), escaped, day(6)).streak, 1)
  assert.equal(endRun(escapeDays(3), busted, day(4)).streak, 0)
})

test('seven days earns a shield that saves the streak once', () => {
  const week = escapeDays(7)
  assert.equal(week.streakShield, true)
  const saved = endRun(week, busted, day(8))
  assert.deepEqual([saved.streak, saved.streakShield], [7, false])
  assert.equal(endRun(saved, escaped, day(9)).streak, 8)
  assert.equal(endRun(saved, busted, day(9)).streak, 0)
})

test('a missed day shows as no streak; old runs change nothing', () => {
  assert.equal(publicProfile(escapeDays(3), day(6)).streak, 0)
  assert.equal(publicProfile(escapeDays(3), day(4)).streak, 3)
  assert.equal(endRun(escapeDays(3), busted, day(2)).streak, 3)
})

test('10% of PTS plus 200 per sector; bonus waits for the goal', () => {
  const p = escapeDays(1)
  assert.equal(settle(p, {[day(1)]: 49_999}, day(1)).shards, 300)
  assert.equal(settle(p, {[day(1)]: 50_000}, day(1)).shards, 375)
  assert.deepEqual(settle(p, {}, day(9)).due, {})
})

test('expedition log names a contract day', () => {
  const log = expeditionLog({...escaped, contract: 'surge'}, 'hasan', day(2), 1)
  assert.ok(log.includes('· DATA SURGE'))
})

test('expedition log has the result and no positions', () => {
  const log = expeditionLog({...escaped, log: '⬛💾🌀'}, 'hasan', day(2), 3)
  assert.equal(
    log,
    '[Expedition #2] u/hasan 🔥3 — EXTRACTED Sector 1 (1,000 PTS) in 34s\n\n⬛💾🌀',
  )
})

test('catalog: 6 avatars, 4 trails, 4 calling cards, at the set prices', () => {
  const prices = (kind: string): number[] =>
    Object.values(SKINS)
      .filter(skin => skin.kind === kind)
      .map(skin => skin.price)
  assert.deepEqual(prices('avatar'), [0, 1000, 3000, 7500, 12_000, 25_000])
  assert.deepEqual(prices('trail'), [0, 500, 1500, 3500])
  assert.deepEqual(prices('card'), [0, 750, 2000, 5000])
})

test('calling cards are bought and worn like other gear', () => {
  const start = {...newProfile(), shards: 800}
  assert.equal(start.card, 'grid')
  assert.ok(start.owned.includes('grid'))
  const bought = useSkin(start, 'matrix')
  assert.equal(bought?.card, 'matrix')
  assert.equal(bought?.shards, 50)
  assert.equal(useSkin(start, 'apex'), undefined) // 5,000 is out of reach
  assert.equal(useSkin(start, 'nonsense' as SkinId), undefined)
  // Wearing another kind does not change the card.
  assert.equal(useSkin(start, 'cyan')?.card, 'grid')
})

test('crown prefix: a title for ranks 1 to 3 only', () => {
  assert.equal(crownPrefix(1), '👑 #1 Apex Explorer • ')
  assert.equal(crownPrefix(2), '👑 #2 Elite Runner • ')
  assert.equal(crownPrefix(3), '👑 #3 Vault Raider • ')
  for (const rank of [4, 10, 0, -1, 1.5, undefined]) {
    assert.equal(crownPrefix(rank), '')
  }
})

test('the shared comments open with the crown, the rest is unchanged', () => {
  const plain = expeditionLog({...escaped, log: '⬛'}, 'hasan', day(2), 3)
  assert.equal(
    expeditionLog({...escaped, log: '⬛'}, 'hasan', day(2), 3, 1),
    `👑 #1 Apex Explorer • ${plain}`,
  )
  assert.equal(
    expeditionLog({...escaped, log: '⬛'}, 'hasan', day(2), 3, 7),
    plain,
  )
  const duel = {
    id: 'd',
    date: day(2),
    challenger: 'zed',
    rank: 1,
    target: 10_000,
    avatar: 'rookie' as const,
    open: true,
  }
  assert.match(
    duelLog(escaped, 'hasan', duel, 2),
    /^👑 #2 Elite Runner • \[DUEL WON\] u\/hasan beat/,
  )
  assert.match(duelLog(escaped, 'hasan', duel), /^\[DUEL WON\] u\/hasan beat/)
})
