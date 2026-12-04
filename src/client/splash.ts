import {navigateToPost, requestExpandedMode} from '@devvit/web/client'
import type {T3} from '@devvit/web/shared'
import {
  CONTRACTS,
  type DuelInfo,
  Endpoint,
  type LeaderboardRsp,
  PIONEERS,
  SKINS,
  type StatsRsp,
} from '../shared/api.ts'
import {api} from './fetch.ts'
import {icons} from './icons.ts'

const REFRESH_MS = 60_000 // thousands of feed viewers: keep Redis load low

const el = (id: string): HTMLElement =>
  document.getElementById(id) as HTMLElement

el('emblem').innerHTML = icons.vault
el('how-radar').innerHTML = icons.radar
el('how-node').innerHTML = icons.node
el('how-gate').innerHTML = icons.gate

el('start-btn').addEventListener('click', ev => requestExpandedMode(ev, 'game'))
// Looking around must not start the run: its clock breaks ties.
el('scores-btn').addEventListener('click', ev =>
  requestExpandedMode(ev, 'scores'),
)
el('gear-btn').addEventListener('click', ev => requestExpandedMode(ev, 'gear'))
el('accept-btn').addEventListener('click', ev =>
  requestExpandedMode(ev, 'duel'),
)

let passed = false
let challenger = ''
el('pass-btn').addEventListener('click', () => {
  passed = true
  showPass()
})

/** The warm nudge after "Pass for Now"; Accept stays right underneath. */
function showPass(): void {
  el('pass-btn').hidden = true
  el('duel-text').textContent =
    `No worries — it's a tough vault today, but you've definitely got what it takes to beat u/${challenger}'s record. Jump in whenever you're ready and take your shot at the podium!`
}

/** The Boss Duel post: who holds the crown, and a way in. */
function showDuel(
  duel: DuelInfo,
  stats: StatsRsp,
  board: LeaderboardRsp,
): void {
  challenger = duel.challenger
  el('daily').hidden = true
  el('duel').hidden = false
  el('date').textContent = `BOSS DUEL • ${duel.date}`
  el('duel-avatar').innerHTML = icons.scout(
    SKINS[duel.avatar]?.look ?? '#38bdf8',
  )
  el('duel-rank').textContent = `RANK #${duel.rank} CHALLENGER`
  el('duel-who').textContent = `u/${duel.challenger}`
  el('duel-target').textContent =
    `holds ${duel.target.toLocaleString('en-US')} PTS`
  const own = board.you === duel.challenger
  const final = el('duel-final')
  final.hidden = true
  if (!duel.open) {
    // The day is over: show the final crown and a way to today's vault.
    el('duel-actions').hidden = true
    el('duel-text').textContent = 'This duel has ended. Final crown:'
    final.hidden = false
    final.replaceChildren(
      ...board.top.slice(0, 3).map(({name, loot}) => {
        const row = document.createElement('li')
        row.textContent = `u/${name}: ${loot.toLocaleString('en-US')} PTS`
        return row
      }),
    )
    const today = el('today-btn')
    today.hidden = !stats.todayPost
    today.onclick = () => {
      if (stats.todayPost) navigateToPost(stats.todayPost as T3)
    }
    return
  }
  el('duel-actions').hidden = false
  if (own) {
    el('duel-text').textContent =
      'Your challenge is live. Come back later to see who steps up!'
    el('accept-btn').hidden = true
    el('pass-btn').hidden = true
  } else if (passed) {
    showPass()
  } else {
    el('duel-text').textContent =
      'Beat their record on a fresh board for a Giant-Slayer bonus.'
  }
}

async function showStats(): Promise<void> {
  try {
    const [stats, board] = await Promise.all([
      api<StatsRsp>(Endpoint.Stats),
      api<LeaderboardRsp>(Endpoint.Leaderboard),
    ])
    if (stats.duel) return showDuel(stats.duel, stats, board)
    const protocol = CONTRACTS[stats.contract]
    const twist = stats.contract !== 'standard'
    el('date').textContent = `DAILY EXPEDITION • ${stats.date}`
    el('players').textContent = stats.players
      ? `${stats.players}`
      : 'Be the first!'
    el('players-note').textContent = stats.topLoot
      ? `Best ${stats.topLoot.toLocaleString('en-US')} PTS`
      : 'No extractions yet'
    el('protocol').textContent = protocol.label
    el('protocol-note').textContent = twist ? protocol.note : 'Classic rules'
    el('protocol-card').classList.toggle('active', twist)
    el('pioneer').textContent = stats.pioneersLeft
      ? `${stats.pioneersLeft}/${PIONEERS} Left`
      : 'All claimed'
    const leader = board.top[0]
    el('top').textContent = leader
      ? `#1 u/${leader.name} · ${leader.loot.toLocaleString('en-US')} PTS`
      : ''
  } catch (err) {
    console.error(err) // decoration only; the buttons still work
  }
}

void showStats()
// Nothing is fetched while the card is off screen; coming back refreshes at once.
setInterval(() => {
  if (!document.hidden) void showStats()
}, REFRESH_MS)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void showStats()
})
