import assert from 'node:assert/strict'
import {test} from 'node:test'
import {ENTRANCE, type Run} from '../shared/api.ts'
import {
  buy,
  cashOut,
  type Floor,
  goDeeper,
  makeFloor,
  move,
  neighbours,
  newRun,
  rollContract,
  scan,
  solve,
} from './game.ts'

// Straight corridor: 45 38 31 24 17 10 3. Laser at 44, gold at 38 and 31.
const floor: Floor = {door: 3, lasers: [44], gold: [38, 31]}
const floors = [floor, floor, floor]

function walk(run: Run, ...steps: number[]): Run {
  for (const to of steps) {
    const next = move(run, floors, to, 1)
    assert.ok(next, `move to ${to}`)
    run = next
  }
  return run
}

test('every sector can be finished without a guess, within 8 energy', () => {
  for (let n = 0; n < 900; n++) {
    const number = 1 + (n % 3)
    const f = makeFloor(number)
    assert.ok(!f.lasers.includes(ENTRANCE) && !f.lasers.includes(f.door))
    assert.equal(new Set(f.lasers).size, f.lasers.length)
    assert.ok(!f.gold.some(node => f.lasers.includes(node)))
    // Entrance radar is always a dot: no hazard beside the start.
    assert.ok(!neighbours(ENTRANCE).some(n => f.lasers.includes(n)))
    const route = solve(f)
    assert.ok(route)
    // Replay it through the real rules: no hazard, no illegal action.
    let run: Run = {...newRun([f, f, f], 0), energy: 8}
    for (const action of route) {
      // A Data Node pulse may already have marked this tile.
      if ('scan' in action && action.scan in run.scanned) continue
      const next =
        'move' in action
          ? move(run, [f, f, f], action.move, 1)
          : scan(run, [f, f, f], action.scan)
      assert.ok(next, JSON.stringify(action))
      run = next
    }
    assert.equal(run.status, 'door')
    assert.ok(!run.log.includes('🔥'))
  }
})

test('the solver refuses a sector that is walled in', () => {
  assert.equal(solve({door: 3, lasers: [38, 44, 46], gold: []}), undefined)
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

test('a bust records how close it was and what was dropped, without the map', () => {
  const run = walk({...newRun(floors, 0), floor: 2, loot: 900}, 44)
  assert.deepEqual(run.bust, {
    distance: 7,
    dropped: 900,
    reason: 'hazard',
  }) // no hazard map
  assert.equal(newRun(floors, 0).bust, undefined)
})

test('a Data Node scans its four neighbours, free and only once', () => {
  // Hazard 37 is left of the node at 38; 44 is diagonal and stays unmarked.
  const f: Floor = {door: 3, lasers: [37, 44], gold: [38]}
  const run = move(newRun([f, f, f], 0), [f, f, f], 38, 1)
  assert.ok(run)
  assert.equal(run.scanned[37], true) // hazard, shown red
  assert.equal(run.scanned[39], false) // clear
  assert.equal(run.scanned[31], false)
  assert.equal(44 in run.scanned, false) // diagonals are not scanned
  assert.equal(ENTRANCE in run.scanned, false) // already visited
  assert.equal(run.scans, 2) // no scan spent
  // Stepping off and back changes nothing.
  const back = move(move(run, [f, f, f], 45, 1) as Run, [f, f, f], 38, 1)
  assert.deepEqual(back?.scanned, run.scanned)
})

test('contract roll: standard share, and every twist can come up', () => {
  // A small seeded generator keeps this test repeatable.
  let seed = 12345
  const random = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
  const counts: {[key: string]: number} = {}
  const rolls = 20_000
  for (let n = 0; n < rolls; n++) {
    const contract = rollContract(random)
    counts[contract] = (counts[contract] ?? 0) + 1
  }
  const standard = (counts.standard ?? 0) / rolls
  assert.ok(standard > 0.37 && standard < 0.43, `standard share ${standard}`)
  for (const name of ['surge', 'optics', 'sale', 'solar']) {
    assert.ok((counts[name] ?? 0) > rolls * 0.12, name)
  }
})

test('contract roll: edges of the dice', () => {
  assert.equal(
    rollContract(() => 0.39),
    'standard',
  )
  assert.equal(
    rollContract(() => 0.4),
    'optics',
  ) // 0.4 is not standard; the twist roll floor(0.4 × 4) = 1 is optics
  assert.equal(
    rollContract(() => 0.99),
    'solar',
  )
  // Practice uses a 50% standard share.
  assert.equal(
    rollContract(() => 0.45, 0.5),
    'standard',
  )
})

test('DATA SURGE doubles Data Nodes, SOLAR BOOST gives 12 energy', () => {
  const surge = newRun(floors, 0, 'surge')
  assert.equal(walk(surge, 38).loot, 1000) // 500 × 2
  assert.equal(newRun(floors, 0, 'solar').energy, 12)
  assert.equal(newRun(floors, 0).energy, 10)
})

test('EXTRA OPTICS gives 3 scans, every sector', () => {
  const run = newRun(floors, 0, 'optics')
  assert.equal(run.scans, 3)
  const door = walk(run, 38, 31, 24, 17, 10, 3)
  assert.equal(goDeeper(door, floors)?.scans, 3)
  assert.equal(newRun(floors, 0).scans, 2)
})

test('BLACK MARKET SALE halves tool prices', () => {
  const run = {...newRun(floors, 0, 'sale'), loot: 800}
  assert.equal(buy(run, 'scan')?.loot, 550) // 250
  assert.equal(buy(run, 'cell')?.loot, 300) // 500
  assert.equal(buy(run, 'shield')?.loot, 50) // 750
  assert.equal(buy({...newRun(floors, 0), loot: 800}, 'shield'), undefined)
})

test('a scan is never spent on a Data Node or the gate', () => {
  const start = newRun(floors, 0)
  // 38 is a Data Node in the test corridor.
  assert.equal(scan(start, floors, 38), undefined)
  assert.equal(start.scans, 2)
})

test('a sector always generates, even if the random source is degenerate', () => {
  for (const sector of [1, 2, 3]) {
    const f = makeFloor(sector, () => 0)
    assert.ok(solve(f))
  }
})

test('hazard steps are remembered, shielded ones too', () => {
  const hit = walk(newRun(floors, 0), 44)
  assert.deepEqual(hit.hits, [144])
  const shielded = walk({...newRun(floors, 0), shield: true, floor: 2}, 44)
  assert.deepEqual(shielded.hits, [244])
  assert.deepEqual(walk(newRun(floors, 0), 38).hits, [])
})

test('no floor 4', () => {
  const run: Run = {...newRun(floors, 0), floor: 3, status: 'door'}
  assert.equal(goDeeper(run, floors), undefined)
})
