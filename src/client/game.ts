import {
  type ChampionRsp,
  diagonals,
  ENTRANCE,
  Endpoint,
  FLOORS,
  ITEMS,
  type Item,
  type JoinRsp,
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
  type View,
} from '../shared/api.ts'
import {api} from './fetch.ts'
import {sound, toggleSound} from './sound.ts'

const el = <T extends HTMLElement = HTMLElement>(id: string): T =>
  document.getElementById(id) as T
const board = el('board')
const panel = el('panel')
const message = el('message')
const market = el('market')
const actions = el('actions')
const scores = el('scores')
const locker = el<HTMLDialogElement>('locker')

const BUST_REVEAL_MS = 2000
const REPLAY_MS = 4000

let view: View | undefined
let mode: Mode = 'daily'
let busy = false
let scanning = false
let pinning = false
let joined = false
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

const money = (n: number): string => `$${n.toLocaleString('en-US')}`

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

async function step(to: number): Promise<void> {
  const run = view?.run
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
    el('scores-title').textContent = `Top thieves ${date}`
    el('scores-list').replaceChildren(
      ...top.map(score => {
        const row = document.createElement('li')
        const badge = document.createElement('span')
        badge.textContent = '● '
        badge.style.color = SKINS[score.trail].look
        const flame = score.streak > 1 ? ` 🔥${score.streak}` : ''
        row.append(
          badge,
          `u/${score.name}${flame}: ${money(score.loot)} in ${score.seconds}s`,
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
        message.textContent = `u/${name}’s run: floor ${floor}`
      }
      for (const tile of tiles) tile.classList.remove('here')
      const tile = tiles[spot % 100]
      tile?.classList.add('here', 'safe')
      if (tile) tile.textContent = SKINS[avatar].look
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

async function join(btn: HTMLButtonElement): Promise<void> {
  btn.disabled = true
  try {
    await api<JoinRsp>(Endpoint.Join, {})
    joined = true
    btn.textContent = 'Joined ✓'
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

function renderLocker(): void {
  if (!view) return
  const {profile} = view
  el('bank').textContent = `Banked: ${money(profile.bank)}`
  el('skins').replaceChildren(
    ...(Object.keys(SKINS) as SkinId[]).map(id => {
      const skin = SKINS[id]
      const owned = profile.owned.includes(id)
      const worn = profile.avatar === id || profile.trail === id
      const look = skin.kind === 'avatar' ? skin.look : '●'
      const state = worn
        ? 'wearing'
        : owned
          ? 'wear'
          : `buy ${money(skin.price)}`
      const btn = button(`${look} ${skin.label}: ${state}`, () => {
        void send(Endpoint.Skin, {mode, skin: id}).then(renderLocker)
      })
      if (skin.kind === 'trail') btn.style.borderColor = skin.look
      btn.disabled = worn || (!owned && profile.bank < skin.price)
      return btn
    }),
  )
}

function renderHud(run: Run): void {
  if (!view) return
  const {syndicate, profile} = view
  el('floor').textContent = `Floor ${run.floor}/${FLOORS}`
  el('energy').textContent = `⚡ ${run.energy}${run.shield ? ' 🛡' : ''}`
  el('loot').textContent = money(run.loot)
  const flame = profile.streak ? `🔥${profile.streak} ` : ''
  const shield = profile.streakShield ? '(streak shield) ' : ''
  el('mode').textContent =
    flame + shield + (mode === 'practice' ? 'Practice (unscored)' : '')
  const bar = el<HTMLProgressElement>('syndicate')
  bar.max = SYNDICATE_TARGET
  bar.value = syndicate
  el('syndicate-label').textContent =
    syndicate >= SYNDICATE_TARGET
      ? `Syndicate goal cracked! +${SYNDICATE_BONUS * 100}% bank bonus`
      : `Syndicate: ${money(syndicate)} / ${money(SYNDICATE_TARGET)}`
}

function renderTile(run: Run, i: number): void {
  const tile = tiles[i]
  if (!tile || !view) return
  const {ghosts, profile} = view
  const seen = run.seen[i]
  const here = i === run.pos
  const reachable = run.status === 'active' && adjacent(run.pos, i)
  const scanned = seen ? undefined : run.scanned[i]
  const gold = !seen && run.gold.includes(i)
  const fever = !seen && run.fever === i
  const scorched = !seen && ghosts.scorched.includes(i)
  const trail = seen ? undefined : ghosts.steps[i]
  const pinned = ghosts.pins.some(pin => pin.tile === i)
  tile.className = [
    seen?.tile,
    (scanned === true || scorched) && 'laser',
    scanned === false && !scorched && 'clear',
    fever && 'fever',
    trail && 'ghost',
    pinned && 'pinned',
    here && 'here',
    seen?.diag === true && 'diag-hot',
    seen?.diag === false && 'diag-clear',
    reachable && (scanning ? 'scannable' : 'reachable'),
  ]
    .filter(Boolean)
    .join(' ')
  tile.style.setProperty('--trail', trail ? SKINS[trail].look : 'transparent')

  let text = gold ? '💰' : fever ? '?' : scanned === false ? '✓' : ''
  if (scorched) text = '⚠'
  if (scanned) text = '🔥'
  if (seen) text = seen.tile === 'laser' ? '🔥' : `${seen.near}`
  if (seen?.tile === 'fever') text = seen.won ? '2×' : '−2'
  if (i === run.door) text = '🚪'
  if (here) {
    const near = seen?.tile === 'laser' ? '' : (seen?.near ?? '')
    text = `${SKINS[profile.avatar].look}${near}`
  }
  tile.textContent = text
  tile.setAttribute(
    'aria-label',
    [
      `row ${Math.floor(i / SIZE) + 1} column ${(i % SIZE) + 1}`,
      i === run.door && 'vault door',
      here && 'you are here',
      (seen?.tile === 'laser' || scanned === true) && 'laser',
      scorched && 'another thief hit a laser here',
      trail && 'another thief walked here',
      pinned && 'marker left here',
      scanned === false && 'scanned safe',
      gold && 'gold',
      fever && 'mystery tile',
      seen?.diag === true && 'laser on a diagonal',
      seen?.diag === false && 'diagonals clear',
      seen && seen.tile !== 'laser' && `${seen.near} lasers nearby`,
    ]
      .filter(Boolean)
      .join(', '),
  )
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
  const won = first && run.seen[run.pos]?.won
  if (hit || run.status === 'busted') sound.laser()
  else if (gold || won) sound.gold(gold ? run.streak : 4)
  else sound.pop()
  if (hit || gold || won || run.status === 'busted') {
    void board.offsetWidth // restart the animation
    board.classList.add(gold || won ? 'flash' : 'shake')
  }
  // Pulse the diagonals the first time a gold tile is stepped on.
  const diag = run.seen[run.pos]?.diag
  if (first && diag !== undefined) {
    for (const i of diagonals(run.pos)) {
      tiles[i]?.classList.add(diag ? 'pulse-hot' : 'pulse-clear')
    }
  }
}

/** Light up the busted floor for two seconds. */
function revealBust(lasers: number[]): void {
  const own = animation
  for (const [i, tile] of tiles.entries()) {
    const laser = lasers.includes(i)
    tile.classList.add(laser ? 'reveal-laser' : 'reveal')
    if (laser) tile.textContent = '🔥'
  }
  setTimeout(() => {
    if (own === animation) render(undefined)
  }, BUST_REVEAL_MS)
}

function prompt(run: Run): string {
  const here = run.seen[run.pos]
  if (run.status === 'door') {
    return `Vault open! +8 moves. Carrying ${money(run.loot)}.`
  }
  if (run.status === 'escaped') {
    return `ESCAPED floor ${run.floor} with ${money(run.loot)}! ${view?.rival ?? ''}`
  }
  if (run.status === 'busted') {
    const steps = run.bust?.distance === 1 ? 'step' : 'steps'
    return run.bust
      ? `BUSTED: ${run.bust.distance} ${steps} from the ${money(2000 * run.floor)} vault door. Dropped ${money(run.bust.dropped)}.`
      : 'BUSTED! You leave with $0.'
  }
  if (scanning) return 'Pick a tile next to you to scan it.'
  if (here?.tile === 'fever') {
    return here.won
      ? '2× VAULT FEVER! Bag doubled.'
      : 'Fever bit back: −2 moves.'
  }
  if (here?.diag !== undefined) {
    return here.diag
      ? 'Gold pulse: a laser sits on a diagonal!'
      : 'Gold pulse: all diagonals are clear.'
  }
  return 'Tap a glowing tile. Numbers = lasers next to it.'
}

function renderButtons(run: Run): void {
  market.replaceChildren()
  actions.replaceChildren()
  if (run.status === 'active') {
    const scanBtn = button(
      scanning ? 'Cancel scan' : `Use scan (${run.scans})`,
      toggleScan,
    )
    scanBtn.disabled = !run.scans
    actions.append(scanBtn)
    for (const item of Object.keys(ITEMS) as Item[]) {
      const {label, price} = ITEMS[item]
      const btn = button(`${label} ${money(price)}`, () => {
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
      button('Cash out', () => void send(Endpoint.CashOut, {mode})),
    )
    if (run.floor < FLOORS) {
      actions.append(
        button(
          `Go to floor ${run.floor + 1} (a laser = BUSTED)`,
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
    const joinBtn = button(joined ? 'Joined ✓' : '➕ Join subreddit', () => {
      void join(joinBtn)
    })
    joinBtn.disabled = joined
    actions.append(joinBtn)
    if (mode === 'daily') {
      const post = button(
        view?.shared ? 'Posted ✓' : '💬 Post heist log',
        () => void share(post),
      )
      post.disabled = !!view?.shared
      actions.append(post)
    }
    actions.append(
      button('Practice heist', () => start('practice')),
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
  message.textContent = pinning
    ? 'Pick a message, then tap a tile you walked on.'
    : prompt(run)
  renderPins()
  renderButtons(run)
  panel.dataset.status = run.status
  if (before && before.status !== 'busted' && run.bust) {
    revealBust(run.bust.lasers)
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
  el('mute').textContent = on ? '🔊' : '🔇'
  el('mute').setAttribute('aria-pressed', `${on}`)
})
el('locker-open').addEventListener('click', () => {
  renderLocker()
  locker.showModal()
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
      message.textContent = 'This vault is closed. Play today’s post!'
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
