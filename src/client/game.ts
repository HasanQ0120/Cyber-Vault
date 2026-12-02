import {
  type ChampionRsp,
  CONTRACTS,
  ENTRANCE,
  Endpoint,
  FLOORS,
  ITEMS,
  type Item,
  type LeaderboardRsp,
  type Mode,
  PIN_MESSAGES,
  type Run,
  type ShareRsp,
  SIZE,
  SKINS,
  type SkinId,
  SYNDICATE_BONUS,
  SYNDICATE_TARGET,
  toolPrice,
  type View,
} from '../shared/api.ts'
import {api} from './fetch.ts'
import {icons} from './icons.ts'
import {sound, toggleSound} from './sound.ts'

const el = <T extends HTMLElement = HTMLElement>(id: string): T =>
  document.getElementById(id) as T
const board = el('board')
const panel = el('panel')
const message = el('message')
const market = el('market')
const flashEl = el('flash')
const actions = el('actions')
const scores = el('scores')
const gearShop = el<HTMLDialogElement>('gear')

const BUST_REVEAL_MS = 2000
const REPLAY_MS = 4000

let view: View | undefined
let mode: Mode = 'daily'
let busy = false
let scanning = false
let pinning = false
let pinMessage = 0
/** Bumped to cancel a running reveal or replay. */
let animation = 0

const tiles = Array.from({length: SIZE * SIZE}, (_, i) => {
  const tile = document.createElement('button')
  tile.type = 'button'
  tile.addEventListener('click', () => void step(i))
  board.append(tile)
  return tile
})

const points = (n: number): string => `${n.toLocaleString('en-US')} PTS`
const shards = (n: number): string => `${n.toLocaleString('en-US')} ⚡`
/** 1000 -> 1k, 1500 -> 1.5k, for the compact tool row. */
const compact = (n: number): string => (n >= 1000 ? `${n / 1000}k` : `${n}`)
const radar = (n: number): string => `<b class="n${n}">${n === 0 ? '·' : n}</b>`

function adjacent(a: number, b: number): boolean {
  const rows = Math.abs(Math.floor(a / SIZE) - Math.floor(b / SIZE))
  return rows + Math.abs((a % SIZE) - (b % SIZE)) === 1
}

function showError(err: unknown): void {
  message.textContent = err instanceof Error ? err.message : `${err}`
}

/** One request at a time; show the error and keep the last good state. */
async function send(endpoint: Endpoint, body?: object): Promise<void> {
  if (busy) return
  busy = true
  try {
    const before = view?.run
    view = await api<View>(endpoint, body)
    scanning = false
    pinning = false
    animation++
    render(before ?? undefined)
  } catch (err) {
    // A refusal means this board is stale (other tab, new day): reload it.
    if (err instanceof Error && err.message === 'not allowed') await resync()
    else showError(err)
  } finally {
    busy = false
  }
}

async function resync(): Promise<void> {
  try {
    view = await api<View>(Endpoint.State)
    mode = 'daily'
    scanning = false
    pinning = false
    animation++
    if (view.run) render(undefined)
    // No run saved any more: a page load starts one.
    else location.reload()
    message.textContent = 'Your board was out of date, so it was reloaded.'
  } catch (err) {
    showError(err)
  }
}

/** A scan needs an adjacent, unvisited, unchecked tile that is not the gate. */
function scannable(run: Run, i: number): boolean {
  return (
    run.status === 'active' &&
    run.scans > 0 &&
    adjacent(run.pos, i) &&
    !run.seen[i] &&
    i !== run.door &&
    !(i in run.scanned)
  )
}

async function step(to: number): Promise<void> {
  const run = view?.run
  if (scanning && run && !scannable(run, to)) return
  if (pinning && run?.seen[to]) {
    return send(Endpoint.Pin, {tile: to, message: pinMessage})
  }
  if (run?.status !== 'active' || !adjacent(run.pos, to)) return
  await send(scanning ? Endpoint.Scan : Endpoint.Move, {mode, to})
}

function toggleScan(): void {
  const run = view?.run
  if (run?.status !== 'active' || !run.scans) return
  scanning = !scanning
  render(run)
  actions.querySelector('button')?.focus()
}

function start(next: Mode): void {
  mode = next
  void send(Endpoint.Start, {mode})
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.textContent = label
  btn.addEventListener('click', onClick)
  return btn
}

function showBoard(show: boolean): void {
  board.hidden = !show
  scores.hidden = show
}

async function toggleScores(): Promise<void> {
  if (!scores.hidden) return showBoard(true)
  // Markers are placed on the board, which the leaderboard replaces.
  if (pinning) {
    pinning = false
    render(undefined)
  }
  try {
    const {date, top} = await api<LeaderboardRsp>(Endpoint.Leaderboard)
    el('scores-title').textContent = `Top explorers ${date}`
    el('scores-list').replaceChildren(
      ...top.map(score => {
        const row = document.createElement('li')
        const badge = document.createElement('span')
        badge.textContent = '● '
        badge.style.color = SKINS[score.trail].look
        const flame = score.streak > 1 ? ` 🔥${score.streak}` : ''
        row.append(
          badge,
          `u/${score.name}${flame}: ${points(score.loot)} in ${score.seconds}s`,
        )
        return row
      }),
    )
    el('scores-empty').hidden = top.length > 0
    el('watch').hidden = !top.length
    showBoard(false)
  } catch (err) {
    showError(err)
  }
}

/** Play the top scorer's path on a blank board in about four seconds. */
async function replayChampion(): Promise<void> {
  try {
    const {name, avatar, path} = await api<ChampionRsp>(Endpoint.Champion)
    const own = ++animation
    showBoard(true)
    for (const tile of tiles) {
      tile.className = ''
      tile.textContent = ''
      tile.removeAttribute('aria-label')
    }
    market.replaceChildren()
    actions.replaceChildren(
      button('Back', () => {
        animation++
        render(undefined)
      }),
    )
    let floor = 0
    for (const spot of path) {
      if (own !== animation) return
      const next = Math.floor(spot / 100)
      if (next !== floor) {
        floor = next
        for (const tile of tiles) {
          tile.className = ''
          tile.textContent = ''
        }
        message.textContent = `u/${name}’s run: Sector ${floor}`
      }
      for (const tile of tiles) tile.classList.remove('here')
      const tile = tiles[spot % 100]
      tile?.classList.add('here', 'safe')
      if (tile) tile.innerHTML = icons.scout(SKINS[avatar].look)
      sound.pop()
      await new Promise(done => setTimeout(done, REPLAY_MS / path.length))
      if (tile && own === animation) tile.textContent = '·'
    }
  } catch (err) {
    showError(err)
  }
}

async function share(btn: HTMLButtonElement): Promise<void> {
  btn.disabled = true
  try {
    await api<ShareRsp>(Endpoint.Share, {})
    btn.textContent = 'Posted ✓'
    if (view) view.shared = true
  } catch (err) {
    btn.disabled = false
    showError(err)
  }
}

/** Marker phrase picker shown while placing a pin. */
function pinPicker(): HTMLSelectElement {
  const select = document.createElement('select')
  select.setAttribute('aria-label', 'Marker message')
  select.append(...PIN_MESSAGES.map((text, i) => new Option(text, `${i}`)))
  select.value = `${pinMessage}`
  select.addEventListener('change', () => {
    pinMessage = Number(select.value)
  })
  return select
}

function renderPins(): void {
  el('pins').replaceChildren(
    ...(view?.ghosts.pins ?? []).map(({tile, name, message}) => {
      const row = document.createElement('li')
      const at = `row ${Math.floor(tile / SIZE) + 1}, column ${(tile % SIZE) + 1}`
      row.textContent = `📌 u/${name} (${at}): ${PIN_MESSAGES[message]}`
      return row
    }),
  )
}

function renderGear(): void {
  if (!view) return
  const {profile} = view
  el('shards').textContent = `Tech Shards: ${shards(profile.shards)}`
  el('skins').replaceChildren(
    ...(Object.keys(SKINS) as SkinId[]).map(id => {
      const skin = SKINS[id]
      const owned = profile.owned.includes(id)
      const worn = profile.avatar === id || profile.trail === id
      const state = worn
        ? 'wearing'
        : owned
          ? 'wear'
          : `buy ${shards(skin.price)}`
      const btn = button('', () => {
        void send(Endpoint.Skin, {mode, skin: id}).then(renderGear)
      })
      const icon = document.createElement('span')
      icon.className = 'icon'
      icon.innerHTML =
        skin.kind === 'avatar'
          ? icons.scout(skin.look)
          : `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7" fill="${skin.look}" stroke="#07152b" stroke-width="2"/></svg>`
      btn.replaceChildren(icon, `${skin.label}: ${state}`)
      if (skin.kind === 'trail') btn.style.borderColor = skin.look
      btn.disabled = worn || (!owned && profile.shards < skin.price)
      return btn
    }),
  )
}

function renderHud(run: Run): void {
  if (!view) return
  const {syndicate, profile} = view
  el('floor').textContent = `Sector ${run.floor}/${FLOORS}`
  el('energy').textContent = `⚡ ${run.energy}${run.shield ? ' 🛡' : ''}`
  el('loot').textContent = points(run.loot)
  const banner = el('contract')
  const contract = CONTRACTS[run.contract]
  banner.hidden = run.contract === 'standard'
  banner.textContent = `${contract.label}: ${contract.note}`
  const flame = profile.streak ? `🔥${profile.streak} ` : ''
  const shield = profile.streakShield ? '(streak shield) ' : ''
  el('mode').textContent =
    flame + shield + (mode === 'practice' ? 'Practice' : '')
  const bar = el<HTMLProgressElement>('syndicate')
  bar.max = SYNDICATE_TARGET
  bar.value = syndicate
  const label =
    syndicate >= SYNDICATE_TARGET
      ? `Subreddit Vault cracked! +${SYNDICATE_BONUS * 100}% Tech Shards`
      : `Subreddit Vault: ${syndicate.toLocaleString('en-US')} / ${points(SYNDICATE_TARGET)}`
  el('syndicate-label').textContent = label
  bar.title = label
}

function renderTile(run: Run, i: number): void {
  const tile = tiles[i]
  if (!tile || !view) return
  const {ghosts, profile} = view
  const seen = run.seen[i]
  const here = i === run.pos
  const reachable = run.status === 'active' && adjacent(run.pos, i)
  const target = scanning && scannable(run, i)
  const scanned = seen ? undefined : run.scanned[i]
  const gold = !seen && run.gold.includes(i)
  const scorched = !seen && ghosts.scorched.includes(i)
  const trail = seen ? undefined : ghosts.steps[i]
  const pinned = ghosts.pins.some(pin => pin.tile === i)
  tile.className = [
    seen?.tile,
    (scanned === true || scorched) && 'hazard',
    scanned === false && !scorched && 'clear',
    trail && 'ghost',
    pinned && 'pinned',
    here && 'here',
    i === run.door && 'gate',
    target && 'scannable',
    reachable && !scanning && 'reachable',
  ]
    .filter(Boolean)
    .join(' ')
  tile.style.setProperty('--trail', trail ? SKINS[trail].look : 'transparent')

  let html = gold
    ? icons.node
    : scanned === false
      ? '<b class="clear">✓</b>'
      : ''
  if (scorched) html = '⚠'
  if (scanned) html = icons.hazard
  if (seen) html = seen.tile === 'laser' ? icons.hazard : radar(seen.near)
  if (target) html = icons.crosshair
  if (i === run.door) html = icons.gate
  if (here) {
    html = icons.scout(SKINS[profile.avatar].look)
    if (seen && seen.tile !== 'laser') html += radar(seen.near)
  }
  tile.innerHTML = html
  tile.setAttribute(
    'aria-label',
    [
      `row ${Math.floor(i / SIZE) + 1} column ${(i % SIZE) + 1}`,
      i === run.door && 'exit portal',
      here && 'you are here',
      (seen?.tile === 'laser' || scanned === true) && 'hazard',
      scorched && 'another explorer hit a hazard here',
      trail && 'another explorer walked here',
      pinned && 'marker left here',
      scanned === false && 'scanned safe',
      gold && 'data node',
      seen && seen.tile !== 'laser' && `${seen.near} hazards nearby`,
    ]
      .filter(Boolean)
      .join(', '),
  )
}

/** Floating text above a tile, removed when it has faded. */
function popup(i: number, text: string): void {
  const tile = tiles[i]
  if (!tile) return
  const pop = document.createElement('span')
  pop.className = 'pop'
  pop.textContent = text
  pop.style.left = `${tile.offsetLeft + tile.offsetWidth / 2}px`
  pop.style.top = `${tile.offsetTop}px`
  board.append(pop)
  setTimeout(() => pop.remove(), 1000)
}

/** Sound and motion for what just changed. */
function feedback(run: Run, before: Run): void {
  board.classList.remove('shake', 'flash')
  const moved = before.floor === run.floor && before.pos !== run.pos
  if (run.status === 'door' && before.status === 'active') sound.unlock()
  if (!moved) return
  const first = !before.seen[run.pos]
  const hit = first && run.seen[run.pos]?.tile === 'laser'
  const gold = first && run.seen[run.pos]?.tile === 'gold'
  if (hit || run.status === 'busted') sound.laser()
  else if (gold) sound.gold(run.streak)
  else sound.pop()
  if (hit || run.status === 'busted') {
    flashEl.classList.remove('on')
    void flashEl.offsetWidth // restart the animation
    flashEl.classList.add('on')
  }
  if (hit || gold || run.status === 'busted') {
    void board.offsetWidth
    board.classList.add(gold ? 'flash' : 'shake')
  }
  if (gold)
    popup(run.pos, `+${(run.loot - before.loot).toLocaleString('en-US')} PTS`)
  // A Data Node pulse flashes the four tiles beside it: red hazard, green clear.
  if (gold) {
    for (const [i, tile] of tiles.entries()) {
      const found = run.scanned[i]
      if (
        found !== undefined &&
        adjacent(run.pos, i) &&
        !(i in before.scanned)
      ) {
        tile.classList.add(found ? 'pulse-hot' : 'pulse-clear')
      }
    }
  }
}

/** Glow the tiles you walked on this sector for two seconds. */
function revealPath(run: Run): void {
  const own = animation
  for (const spot of run.path) {
    if (Math.floor(spot / 100) === run.floor) {
      tiles[spot % 100]?.classList.add('reveal')
    }
  }
  setTimeout(() => {
    if (own === animation) render(undefined)
  }, BUST_REVEAL_MS)
}

function prompt(run: Run): string {
  const here = run.seen[run.pos]
  if (run.status === 'door') {
    return `Portal reached! +8 energy. Unextracted: ${points(run.loot)}.`
  }
  if (run.status === 'escaped') {
    return `DATA EXTRACTED from Sector ${run.floor}: ${points(run.loot)}! ${view?.rival ?? ''}`
  }
  if (run.status === 'busted') {
    const steps = run.bust?.distance === 1 ? 'step' : 'steps'
    return run.bust
      ? `SIGNAL LOST ${run.bust.distance} ${steps} from the portal (+${points(2000 * run.floor)}). Unextracted data lost: ${points(run.bust.dropped)}.`
      : 'SIGNAL LOST.'
  }
  if (scanning) return 'SCAN MODE: Tap an amber tile to check safely'
  if (here?.tile === 'gold') {
    const hazard = tiles.some(
      (_, i) => adjacent(run.pos, i) && !run.seen[i] && run.scanned[i],
    )
    return hazard
      ? 'Data pulse: hazards beside this node are marked red.'
      : 'Data pulse: all four tiles beside this node are clear.'
  }
  return 'Tap a glowing tile. Numbers = hazards next to it. A dot = none.'
}

function renderButtons(run: Run): void {
  market.replaceChildren()
  actions.replaceChildren()
  if (run.status === 'active') {
    const scanBtn = button(
      scanning ? 'Cancel scan' : `Use Scan (${run.scans})`,
      toggleScan,
    )
    scanBtn.disabled = !run.scans
    actions.append(scanBtn)
    for (const item of Object.keys(ITEMS) as Item[]) {
      const {label} = ITEMS[item]
      const price = toolPrice(item, run.contract)
      const btn = button(`${label} • ${compact(price)}`, () => {
        void send(Endpoint.Buy, {mode, item})
      })
      btn.disabled =
        run.loot < price ||
        (item === 'cell' && run.cellUsed) ||
        (item === 'shield' && run.shield)
      market.append(btn)
    }
  } else if (run.status === 'door') {
    actions.append(
      button('Extract Data Safely', () => void send(Endpoint.CashOut, {mode})),
    )
    if (run.floor < FLOORS) {
      actions.append(
        button(
          `Advance to Sector ${run.floor + 1} (a hazard ends the run)`,
          () => void send(Endpoint.Deeper, {mode}),
        ),
      )
    }
  } else {
    if (mode === 'daily' && view?.canPin) {
      if (pinning) {
        actions.append(pinPicker())
      }
      actions.append(
        button(pinning ? 'Cancel marker' : '📌 Leave a marker', () => {
          pinning = !pinning
          render(run)
        }),
      )
    }
    if (mode === 'daily') {
      const post = button(
        view?.shared ? 'Posted ✓' : '💬 Post expedition log',
        () => void share(post),
      )
      post.disabled = !!view?.shared
      actions.append(post)
    }
    actions.append(
      button('Practice run', () => start('practice')),
      button('🏆 Leaderboard', () => void toggleScores()),
    )
  }
}

function render(before: Run | undefined): void {
  const run = view?.run
  if (!run) return
  showBoard(true)
  renderHud(run)
  for (let i = 0; i < tiles.length; i++) renderTile(run, i)
  board.dataset.streak = `${Math.min(run.streak, 4)}`
  if (before) feedback(run, before)
  message.className = scanning ? 'mode' : ''
  message.textContent = pinning
    ? 'Pick a message, then tap a tile you walked on.'
    : prompt(run)
  renderPins()
  renderButtons(run)
  panel.dataset.status = run.status
  if (before && before.status !== 'busted' && run.bust) {
    revealPath(run)
  }
}

document.addEventListener('keydown', ev => {
  // Leave keys alone while a dialog or the marker picker has them.
  if (document.querySelector('dialog[open]') || pinning) return
  if (ev.key === 's' || ev.key === 'S') return toggleScan()
  const offset = {
    ArrowUp: -SIZE,
    ArrowDown: SIZE,
    ArrowLeft: -1,
    ArrowRight: 1,
  }[ev.key]
  const run = view?.run
  if (!offset || !run) return
  ev.preventDefault()
  const to = run.pos + offset
  if (to >= 0 && to < SIZE * SIZE) void step(to)
})

el('mute').addEventListener('click', () => {
  const on = toggleSound()
  el('mute').innerHTML = on ? icons.soundOn : icons.soundOff
  el('mute').setAttribute('aria-pressed', `${on}`)
})
el('help-open').innerHTML = icons.help
el('gear-open').innerHTML = icons.shop
el('mute').innerHTML = icons.soundOff
el('gear-open').addEventListener('click', () => {
  renderGear()
  gearShop.showModal()
})
el('help-open').addEventListener('click', () => {
  el<HTMLDialogElement>('help').showModal()
})
el('watch').addEventListener('click', () => void replayChampion())

async function init(): Promise<void> {
  tiles[ENTRANCE]?.classList.add('here')
  try {
    view = await api<View>(Endpoint.State)
    if (!view.loggedIn) {
      message.textContent = 'Log in to Reddit to play.'
    } else if (view.run) {
      render(undefined)
    } else if (!view.open) {
      message.textContent = 'This expedition is closed. Play today’s post!'
      actions.replaceChildren(
        button('🏆 Leaderboard', () => void toggleScores()),
      )
    } else {
      start('daily')
    }
  } catch (err) {
    showError(err)
  }
}

void init()
