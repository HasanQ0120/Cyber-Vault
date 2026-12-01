import assert from 'node:assert/strict'
import {test} from 'node:test'
import {diagonals, ENTRANCE, type Run} from '../shared/api.ts'
import {
  buy,
  cashOut,
  type Floor,
  goDeeper,
  makeFloor,
  move,
  neighbours,
  newRun,
  scan,
} from './game.ts'

// Straight corridor: 45 38 31 24 17 10 3. Laser at 44, gold at 38 and 31.
const floor: Floor = {door: 3, lasers: [44], gold: [38, 31], fever: 46}
const floors = [floor, floor, floor]

function walk(run: Run, ...steps: number[]): Run {
  for (const to of steps) {
    const next = move(run, floors, to, 1)
    assert.ok(next, `move to ${to}`)
    run = next
  }
  return run
}

test('every floor has a safe path of 8 steps or fewer', () => {
  for (let n = 0; n < 3000; n++) {
    const f = makeFloor(1 + (n % 3))
    assert.ok(!f.lasers.includes(ENTRANCE) && !f.lasers.includes(f.door))
    assert.equal(new Set(f.lasers).size, f.lasers.length)
    assert.ok(!f.lasers.includes(f.fever) && !f.gold.includes(f.fever))
    let frontier = [ENTRANCE]
    const reached = new Set(frontier)
    let steps = 0
    while (!reached.has(f.door) && frontier.length) {
      frontier = frontier
        .flatMap(neighbours)
        // The mystery tile is optional: the safe path avoids it too.
        .filter(i => !reached.has(i) && !f.lasers.includes(i) && i !== f.fever)
      for (const i of frontier) reached.add(i)
      steps++
    }
    assert.ok(reached.has(f.door) && steps <= 8)
  }
})

test('neighbours do not wrap rows', () => {
  assert.deepEqual(neighbours(7).sort(), [0, 14, 8].sort())
})

test('radar counts adjacent lasers', () => {
  assert.equal(newRun(floors, 0).seen[ENTRANCE]?.near, 1)
})

test('rejects non-adjacent moves', () => {
  assert.equal(move(newRun(floors, 0), floors, 3, 1), undefined)
})

test('gold streak, then door adds money and 8 moves', () => {
  const run = walk(newRun(floors, 0), 38, 31, 24, 17, 10, 3)
  assert.equal(run.status, 'door')
  assert.equal(run.loot, 500 + 1000 + 2000)
  assert.equal(run.energy, 10 - 6 + 8)
  assert.equal(cashOut(run, 2)?.status, 'escaped')
})

test('revisited gold pays once and costs a move', () => {
  const run = walk(newRun(floors, 0), 38, 45, 38)
  assert.equal(run.loot, 500)
  assert.equal(run.energy, 7)
})

test('floor 1 laser costs 3, once', () => {
  const run = walk(newRun(floors, 0), 44, 45, 44)
  assert.equal(run.status, 'active')
  assert.equal(run.energy, 10 - 3 - 1 - 1)
})

test('floor 2 laser busts with no loot, and gold doubles', () => {
  const door = walk(newRun(floors, 0), 38, 31, 24, 17, 10, 3)
  const deeper = goDeeper(door, floors)
  assert.ok(deeper)
  assert.equal(walk(deeper, 38).loot, door.loot + 1000)
  const run = walk(deeper, 44)
  assert.equal(run.status, 'busted')
  assert.equal(run.loot, 0)
})

test('running out of moves busts, and a finished run is frozen', () => {
  const run = walk(newRun(floors, 0), 38, 45, 38, 45, 38, 45, 38, 45, 38, 45)
  assert.equal(run.status, 'busted')
  assert.equal(move(run, floors, 38, 2), undefined)
  assert.equal(cashOut(run, 2), undefined)
})

test('reaching the door on the last move counts', () => {
  const run = walk({...newRun(floors, 0), energy: 6}, 38, 31, 24, 17, 10, 3)
  assert.equal(run.status, 'door')
})

test('two scans per floor, free, refilled only on a new floor', () => {
  const start = newRun(floors, 0)
  const one = scan(start, floors, 44)
  assert.ok(one)
  assert.equal(one.scanned[44], true)
  assert.equal(one.energy, start.energy)
  assert.equal(one.pos, start.pos)
  assert.equal(scan(one, floors, 44), undefined) // already checked
  assert.equal(scan(one, floors, 3), undefined) // not adjacent
  const two = scan(one, floors, 46)
  assert.ok(two)
  assert.equal(two.scanned[46], false)
  const moved = walk(two, 38)
  assert.equal(moved.scans, 0)
  assert.equal(scan(moved, floors, 37), undefined)
  const deeper = goDeeper(walk(moved, 31, 24, 17, 10, 3), floors)
  assert.equal(deeper?.scans, 2)
  assert.deepEqual(deeper?.scanned, {})
})

test('black market: prices, limits and no credit', () => {
  const rich = {...newRun(floors, 0), loot: 5000}
  assert.equal(buy(rich, 'scan')?.scans, 3)
  assert.equal(buy(rich, 'scan')?.loot, 4500)
  const cell = buy(rich, 'cell')
  assert.ok(cell)
  assert.equal(cell.energy, 13)
  assert.equal(buy(cell, 'cell'), undefined) // one per floor
  const shield = buy(rich, 'shield')
  assert.ok(shield)
  assert.equal(shield.loot, 3500)
  assert.equal(buy(shield, 'shield'), undefined) // one active
  assert.equal(buy({...rich, loot: 499}, 'scan'), undefined)
  assert.equal(buy(rich, 'toString' as 'scan'), undefined)
  assert.equal(buy({...rich, status: 'door'}, 'scan'), undefined)
})

test('shield absorbs one laser, even a lethal one', () => {
  const run = walk({...newRun(floors, 0), floor: 2, shield: true}, 44)
  assert.equal(run.status, 'active')
  assert.equal(run.energy, 9)
  assert.equal(run.shield, false)
})

test('fever doubles the bag or drains moves, once', () => {
  const start = {...newRun(floors, 0), loot: 700}
  const won = move(start, floors, 46, 1, () => 0)
  assert.equal(won?.loot, 1400)
  assert.equal(won?.seen[46]?.won, true)
  const lost = move(start, floors, 46, 1, () => 0.9)
  assert.equal(lost?.loot, 700)
  assert.equal(lost?.energy, 7)
  assert.ok(won)
  assert.equal(walk(won, 45, 46).loot, 1400)
})

test('a bust records how close it was and what was dropped', () => {
  const run = walk({...newRun(floors, 0), floor: 2, loot: 900}, 44)
  assert.deepEqual(run.bust, {distance: 7, dropped: 900, lasers: [44]})
  assert.equal(newRun(floors, 0).bust, undefined)
})

test('gold reveals whether a diagonal holds a laser', () => {
  // The only laser, 44, is diagonal to 38 but not to 31.
  const run = walk(newRun(floors, 0), 38, 31)
  assert.equal(run.seen[38]?.diag, true)
  assert.equal(run.seen[31]?.diag, false)
  assert.equal(run.seen[ENTRANCE]?.diag, undefined)
})

test('diagonals do not wrap rows', () => {
  assert.deepEqual(diagonals(7), [1, 15])
  assert.deepEqual(diagonals(48), [40])
})

test('no floor 4', () => {
  const run: Run = {...newRun(floors, 0), floor: 3, status: 'door'}
  assert.equal(goDeeper(run, floors), undefined)
})
