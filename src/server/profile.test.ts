import assert from 'node:assert/strict'
import {test} from 'node:test'
import type {Run} from '../shared/api.ts'
import {makeFloors, newRun} from './game.ts'
import {
  endRun,
  heistLog,
  newProfile,
  publicProfile,
  type Stored,
  settle,
} from './profile.ts'

const base = newRun(makeFloors(), 0)
const escaped: Run = {...base, status: 'escaped', loot: 1000, endedAt: 34_000}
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

test('syndicate bonus waits for the target', () => {
  const p = escapeDays(1)
  assert.equal(settle(p, {[day(1)]: 49_999}, day(1)).bank, 1000)
  assert.equal(settle(p, {[day(1)]: 50_000}, day(1)).bank, 1250)
  assert.deepEqual(settle(p, {}, day(9)).due, {})
})

test('heist log has the result and no positions', () => {
  const log = heistLog({...escaped, log: '⬛💰🚪'}, 'hasan', day(2), 3)
  assert.equal(
    log,
    '[Heist #2] u/hasan 🔥3 — ESCAPED Floor 1 ($1,000) in 34s\n\n⬛💰🚪',
  )
})
