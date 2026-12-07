import {navigateToPost} from '@devvit/web/client'
import type {T3} from '@devvit/web/shared'
import {
  type ChallengeRsp,
  type ChampionRsp,
  CONTRACTS,
  CROWNS,
  type CrownRank,
  ENTRANCE,
  Endpoint,
  FLOORS,
  HAZARD_PIN,
  ITEMS,
  type Item,
  type LeaderboardRsp,
  type Mode,
  PIN_MESSAGES,
  type Profile,
  type Run,
  type Score,
  type ShareRsp,
  SIZE,
  SKINS,
  type SkinId,
  type SkinKind,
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
const PODIUM_ROWS = 5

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

/** A gear colour; an id from an older catalogue falls back instead of crashing. */
function lookOf(id: SkinId): string {
  return SKINS[id]?.look ?? SKINS.rookie.look
}

function adjacent(a: number, b: number): boolean {
  const rows = Math.abs(Math.floor(a / SIZE) - Math.floor(b / SIZE))
  return rows + Math.abs((a % SIZE) - (b % SIZE)) === 1
}

function showError(err: unknown): void {
  message.textContent = err instanceof Error ? err.message : `${err}`
}

/** One request at a time; show the error and keep the last good state. */
async function send(
  endpoint: Endpoint,
  body?: object,
  keepModes = false, // equipping gear should not cancel a scan or marker
): Promise<void> {
  if (busy) return
  busy = true
  try {
    const before = view?.run
    view = await api<View>(endpoint, body)
    if (!keepModes) {
      scanning = false
      pinning = false
      animation++
    }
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
    if (mode === 'duel') {
      // Starting a duel again just returns the run you already have.
      view = await api<View>(Endpoint.Start, {mode})
    } else {
      view = await api<View>(Endpoint.State)
      mode = 'daily'
    }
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
    !run.gold.includes(i) &&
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

/** A dark card with a gold-to-green edge, for secondary actions. */
function ghostButton(label: string, onClick: () => void): HTMLButtonElement {
  const btn = button(label, onClick)
  btn.className = 'ghost'
  return btn
}

function showBoard(show: boolean): void {
  board.hidden = !show
  scores.hidden = show
}

/** 👑 + title for a top-3 place; the colour comes from the CSS class. */
function crownPill(rank: CrownRank, short = false): HTMLElement {
  const pill = document.createElement('span')
  pill.className = `crown-pill crown-${rank}`
  const emoji = document.createElement('span')
  emoji.className = 'crown-emoji'
  emoji.textContent = '👑'
  pill.append(emoji, short ? CROWNS[rank] : `#${rank} ${CROWNS[rank]}`)
  return pill
}

/** One ranked row: medal or pill, avatar, name on the left; PTS and time right. */
function scoreCard(
  rank: number,
  score: Score,
  you: string | null,
): HTMLElement {
  const card = document.createElement('li')
  card.className = [
    'card',
    rank === 1 && 'champ',
    `card-${score.card}`,
    score.name === you && 'you',
  ]
    .filter(Boolean)
    .join(' ')
  const badge = document.createElement('span')
  badge.className = rank <= 3 ? 'rank' : 'rank pill'
  if (rank <= 3) badge.innerHTML = icons.rank(rank as 1 | 2 | 3)
  else badge.textContent = `#${rank}`
  const avatar = document.createElement('span')
  avatar.className = 'avatar'
  avatar.style.setProperty('--trail', lookOf(score.trail))
  avatar.innerHTML = icons.scout(lookOf(score.avatar))
  const name = document.createElement('span')
  name.className = 'name'
  name.textContent = `u/${score.name}`
  const names = document.createElement('span')
  names.className = 'names'
  names.append(name)
  const bits = [
    score.streak > 0 && `🔥 ${score.streak}d`,
    score.pioneer && '⭐ Pioneer',
  ].filter(Boolean)
  const sub = document.createElement('span')
  sub.className = 'sub-line'
  if (rank <= 3) sub.append(crownPill(rank as CrownRank, true))
  if (bits.length) {
    const flame = document.createElement('span')
    flame.className = 'flame'
    flame.textContent = bits.join(' · ')
    sub.append(flame)
  }
  if (sub.childElementCount) names.append(sub)
  const who = document.createElement('span')
  who.className = 'who'
  who.append(badge, avatar, names)
  const pts = document.createElement('span')
  pts.className = 'pts'
  pts.textContent = score.loot.toLocaleString('en-US')
  const unit = document.createElement('small')
  unit.textContent = 'PTS'
  pts.append(unit)
  const time = document.createElement('span')
  time.className = 'time'
  time.textContent = `${score.seconds}s`
  const right = document.createElement('span')
  right.className = 'score'
  const nums = document.createElement('span')
  nums.className = 'nums'
  nums.append(pts, time)
  right.append(nums)
  if (rank === 1) {
    const watch = button('▶', () => void replayChampion())
    watch.className = 'watch'
    watch.setAttribute('aria-label', 'Watch #1 run')
    right.append(watch)
  }
  card.append(who, right)
  if (score.name === you) {
    const tag = document.createElement('span')
    tag.className = 'you-tag'
    tag.textContent = 'YOU'
    card.append(tag)
  }
  return card
}

function openSlot(rank: number): HTMLElement {
  const card = document.createElement('li')
  card.className = 'card open'
  const place = ['', '1st', '2nd', '3rd'][rank]
  if (!place) {
    card.textContent = `#${rank} Open Explorer Slot`
    return card
  }
  const emoji = document.createElement('span')
  emoji.className = `slot-crown-${rank}`
  emoji.textContent = '👑'
  card.append(emoji, ` #${rank} Open Slot — Claim ${place} on the podium`)
  return card
}

async function toggleScores(): Promise<void> {
  if (!scores.hidden) return showBoard(true)
  // Markers are placed on the board, which the leaderboard replaces.
  if (pinning) {
    pinning = false
    render(undefined)
  }
  try {
    const {date, top, you} = await api<LeaderboardRsp>(Endpoint.Leaderboard)
    el('scores-title').textContent = `Top Explorers · ${date}`
    const rows = top.map((score, i) => scoreCard(i + 1, score, you))
    // Open slots keep the card looking full until five explorers have finished.
    for (let rank = top.length + 1; rank <= PODIUM_ROWS; rank++) {
      rows.push(openSlot(rank))
    }
    el('scores-list').replaceChildren(...rows)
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
    // Your own result (red text, crown, hazard hint) is not part of their replay; Back redraws it.
    delete panel.dataset.status
    message.className = ''
    el('crown').hidden = true
    el('pins').replaceChildren()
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
        message.textContent = `u/${name}’s run: Sector ${floor} (first half only)`
      }
      for (const tile of tiles) tile.classList.remove('here')
      const tile = tiles[spot % 100]
      tile?.classList.add('here', 'safe')
      if (tile) tile.innerHTML = icons.scout(lookOf(avatar))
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
    await api<ShareRsp>(Endpoint.Share, {mode})
    btn.textContent = 'Posted ✓'
    if (view) view.shared = true
  } catch (err) {
    // Already posted (say, in another tab): show it as done, not as a failure.
    if (
      err instanceof Error &&
      (err.message === 'already posted today' ||
        err.message === 'already posted for this duel')
    ) {
      btn.textContent = 'Posted ✓'
      if (view) view.shared = true
      return
    }
    btn.disabled = false
    showError(err)
  }
}

/** Open a Boss Duel post and go there. */
async function challenge(btn: HTMLButtonElement): Promise<void> {
  btn.disabled = true
  try {
    const {post} = await api<ChallengeRsp>(Endpoint.Challenge, {})
    btn.textContent = 'Challenge posted ✓'
    if (view) view.challenge = null
    message.textContent = 'Your challenge is live. Taking you there…'
    navigateToPost(post as T3)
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
  const {pins, zones} = view?.ghosts ?? {pins: [], zones: []}
  const rows = pins.slice(0, 5).map(({tile, name, message}) => {
    const row = document.createElement('li')
    const where =
      message === HAZARD_PIN
        ? ''
        : ` (row ${Math.floor(tile / SIZE) + 1}, column ${(tile % SIZE) + 1})`
    row.textContent = `📌 u/${name}${where}: ${PIN_MESSAGES[message]}`
    return row
  })
  if (zones.length) {
    const note = document.createElement('li')
    note.textContent = 'Red glow: a hazard was reported somewhere in that area.'
    rows.unshift(note)
  }
  el('pins').replaceChildren(...rows)
}

const SHOP_TABS: {kind: SkinKind; label: string}[] = [
  {kind: 'avatar', label: 'Avatars'},
  {kind: 'trail', label: 'Trails'},
  {kind: 'card', label: 'Calling Cards'},
]
let shopTab: SkinKind = 'avatar'

/** Large preview: the avatar, a glowing trail, or a miniature leaderboard row. */
function skinPreview(id: SkinId): HTMLElement {
  const skin = SKINS[id]
  const box = document.createElement('span')
  box.style.setProperty('--c', skin.look)
  if (skin.kind === 'avatar') {
    box.className = 'pv-avatar'
    box.innerHTML = icons.scout(skin.look)
  } else if (skin.kind === 'trail') {
    box.className = 'pv-trail'
    box.innerHTML = '<i></i><i></i><i></i>'
  } else {
    box.className = `pv-card card card-${id}`
    box.innerHTML =
      '<span class="rank pill">#1</span><span class="name">u/you</span><span class="pts">16,000</span>'
  }
  return box
}

function skinItem(id: SkinId, profile: Profile): HTMLElement {
  const skin = SKINS[id]
  const owned = profile.owned.includes(id)
  const worn =
    profile.avatar === id || profile.trail === id || profile.card === id
  const affordable = profile.shards >= skin.price
  const state = worn
    ? 'equipped'
    : owned
      ? 'owned'
      : affordable
        ? 'afford'
        : 'locked'
  const price = skin.price.toLocaleString('en-US')
  const label = {
    equipped: '✓ Equipped',
    owned: 'Equip',
    afford: `Buy • ${price} ⚡`,
    locked: `${price} ⚡`,
  }[state]
  const act = button(label, () => {
    void send(Endpoint.Skin, {mode, skin: id}, true).then(renderGear)
  })
  act.className = 'act'
  act.disabled = state === 'equipped' || state === 'locked'
  const name = document.createElement('span')
  name.className = 'item-name'
  name.textContent = skin.label
  const item = document.createElement('div')
  item.className = `item ${state}`
  item.append(skinPreview(id), name, act)
  return item
}

function renderGear(): void {
  if (!view) return
  const {profile} = view
  el('shards').textContent = shards(profile.shards)
  el('tabs').replaceChildren(
    ...SHOP_TABS.map(({kind, label}) => {
      const tab = button(label, () => {
        shopTab = kind
        renderGear()
        el('tabs').querySelector<HTMLElement>('[aria-selected="true"]')?.focus()
      })
      tab.setAttribute('role', 'tab')
      tab.setAttribute('aria-selected', `${kind === shopTab}`)
      return tab
    }),
  )
  const ids = (Object.keys(SKINS) as SkinId[]).filter(
    id => SKINS[id].kind === shopTab,
  )
  el('skins').replaceChildren(...ids.map(id => skinItem(id, profile)))
}

const ico = (svg: string): string => `<i class="ico">${svg}</i>`

function renderHud(run: Run): void {
  if (!view) return
  const {syndicate, profile} = view
  el('floor').textContent = `Sector ${run.floor}/${FLOORS}`
  // Only fixed icons and numbers go into innerHTML here.
  el('energy').innerHTML =
    `${ico(icons.bolt)}${run.energy}${run.shield ? ico(icons.shield) : ''}`
  el('loot').textContent = points(run.loot)
  const banner = el('contract')
  const contract = CONTRACTS[run.contract] ?? CONTRACTS.standard
  banner.hidden = !CONTRACTS[run.contract] || run.contract === 'standard'
  banner.textContent = `${contract.label}: ${contract.note}`
  const flame = profile.streak ? `${ico(icons.streak)}${profile.streak} ` : ''
  const shield = profile.streakShield ? '(streak shield) ' : ''
  const duel = view.duel
  const modeLabel =
    mode === 'practice'
      ? 'Practice'
      : mode === 'duel' && duel
        ? `⚔️ Beat ${duel.target.toLocaleString('en-US')}`
        : ''
  el('mode').innerHTML = flame + shield + modeLabel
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

/** Every tile inside a 3×3 danger zone. */
let dangerTiles = new Set<number>()
function updateDanger(zones: number[]): void {
  dangerTiles = new Set()
  for (const centre of zones) {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const row = Math.floor(centre / SIZE) + dr
        const col = (centre % SIZE) + dc
        if (row >= 0 && row < SIZE && col >= 0 && col < SIZE) {
          dangerTiles.add(row * SIZE + col)
        }
      }
    }
  }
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
  const danger = !seen && dangerTiles.has(i)
  const trail = seen ? undefined : ghosts.steps[i]
  const pinned = ghosts.pins.some(
    pin => pin.tile === i && pin.message !== HAZARD_PIN,
  )
  tile.className = [
    seen?.tile,
    scanned === true && 'hazard',
    scanned === false && 'clear',
    danger && 'danger',
    trail && 'ghost',
    pinned && 'pinned',
    here && 'here',
    i === run.door && 'gate',
    target && 'scannable',
    reachable && !scanning && 'reachable',
  ]
    .filter(Boolean)
    .join(' ')
  tile.style.setProperty('--trail', trail ? lookOf(trail) : 'transparent')

  let html = gold
    ? icons.node
    : scanned === false
      ? '<b class="clear">✓</b>'
      : ''
  if (scanned) html = icons.hazard
  if (seen) html = seen.tile === 'laser' ? icons.hazard : radar(seen.near)
  if (target) html = icons.crosshair
  if (i === run.door) html = icons.gate
  if (here) {
    html = icons.scout(lookOf(profile.avatar))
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
      danger && 'a hazard was reported in this area',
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
    if (own !== animation) return
    for (const tile of tiles) tile.classList.remove('reveal')
  }, BUST_REVEAL_MS)
}

/** What a finished duel run earned, in plain words. */
function duelNote(run: Run): string {
  const outcome = run.duel
  const who = view?.duel?.challenger ?? 'the challenger'
  if (!outcome) return ''
  if (outcome.kind === 'won') {
    return `DUEL WON! You beat u/${who}'s record. +${outcome.bonus} ⚡ Giant-Slayer!`
  }
  if (outcome.kind === 'close') {
    return `Respect, Explorer — you hit ${outcome.pct}% of u/${who}'s target! Most players wouldn't even step into the arena. +${outcome.bonus} ⚡ Courage Bonus!`
  }
  return 'Strong effort against a Top-3 record — refine your radar reads and take another shot tomorrow!'
}

function prompt(run: Run): string {
  const here = run.seen[run.pos]
  if (run.status === 'door') {
    return `Portal reached! +8 energy. Unextracted: ${points(run.loot)}.`
  }
  if (run.status === 'escaped') {
    if (mode === 'practice') {
      return `PRACTICE EXTRACTED: ${points(run.loot)} (not scored)`
    }
    const bonus = run.pioneer ? ' ⭐ Pioneer +15%!' : ''
    return `DATA EXTRACTED from Sector ${run.floor}: ${points(run.loot)}!${bonus} ${view?.rival ?? ''} ${duelNote(run)}`.trim()
  }
  if (run.status === 'busted') {
    const steps = run.bust?.distance === 1 ? 'step' : 'steps'
    const why = run.bust?.reason === 'energy' ? 'out of energy' : 'hazard hit'
    return run.bust
      ? `SIGNAL LOST (${why}), ${run.bust.distance} ${steps} from the portal (+${points(2000 * run.floor)}). Unextracted data lost: ${points(run.bust.dropped)}. ${duelNote(run)}`.trim()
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
  } else if (mode === 'duel') {
    // A duel has no practice run or marker: a winner may post, anyone may look.
    if (run.duel?.kind === 'won') {
      const won = button(
        view?.shared ? 'Posted ✓' : '💬 Post [DUEL WON]',
        () => void share(won),
      )
      won.disabled = !!view?.shared
      actions.append(won)
    }
    actions.append(ghostButton('🏆 Leaderboard', () => void toggleScores()))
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
      // Top 3 only, once a day, until 23:45 UTC: the server decides.
      if (view?.challenge) {
        const duel = button('⚔️ Challenge Subreddit', () => void challenge(duel))
        actions.append(duel)
      }
    }
    actions.append(
      button('Practice run', () => start('practice')),
      ghostButton('🏆 Leaderboard', () => void toggleScores()),
    )
  }
}

/** The result card names you with your crown while you hold a top-3 place. */
function renderCrown(run: Run): void {
  const line = el('crown')
  const held = view?.crown
  line.hidden = !(held && run.status === 'escaped')
  if (!held || run.status !== 'escaped') return
  line.replaceChildren(crownPill(held.rank), `u/${view?.username ?? ''}`)
}

function render(before: Run | undefined): void {
  const run = view?.run
  if (!run) return
  showBoard(true)
  renderHud(run)
  updateDanger(view?.ghosts.zones ?? [])
  for (let i = 0; i < tiles.length; i++) renderTile(run, i)
  board.dataset.streak = `${Math.min(run.streak, 4)}`
  if (before) feedback(run, before)
  message.className = scanning ? 'mode' : ''
  message.textContent = pinning
    ? 'Pick a message, then tap a tile you walked on.'
    : prompt(run)
  renderCrown(run)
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

async function init(): Promise<void> {
  tiles[ENTRANCE]?.classList.add('here')
  // From the title card's buttons: look around, or take up a duel.
  const peek =
    new URLSearchParams(location.search).get('view') ??
    location.pathname.match(/(scores|gear|duel)\.html$/)?.[1]
  const lookOnly = peek === 'scores' || peek === 'gear'
  if (peek === 'duel') mode = 'duel'
  try {
    view = await api<View>(Endpoint.State)
    if (!view.loggedIn) {
      message.textContent = 'Log in to Reddit to play.'
    } else if (mode === 'duel') {
      // Accepting: the server grants the one duel run, or returns the one you have.
      start('duel')
    } else if (view.run) {
      render(undefined)
    } else if (lookOnly || !view.open) {
      message.textContent = view.open
        ? 'Today’s leaderboard. Start when you are ready.'
        : 'This expedition is closed. Final results are in.'
      const today = view.todayPost
      actions.replaceChildren(
        ...(view.open
          ? [button('Start expedition', () => start('daily'))]
          : []),
        ...(today
          ? [button('Go to today’s vault', () => navigateToPost(today as T3))]
          : []),
        ghostButton('🏆 Leaderboard', () => void toggleScores()),
      )
    } else {
      start('daily')
    }
    if (peek === 'scores') await toggleScores()
    if (peek === 'gear') {
      renderGear()
      gearShop.showModal()
    }
  } catch (err) {
    showError(err)
  }
}

void init()
