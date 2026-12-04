import {requestExpandedMode} from '@devvit/web/client'
import {
  CONTRACTS,
  Endpoint,
  type LeaderboardRsp,
  PIONEERS,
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

async function showStats(): Promise<void> {
  try {
    const [stats, board] = await Promise.all([
      api<StatsRsp>(Endpoint.Stats),
      api<LeaderboardRsp>(Endpoint.Leaderboard),
    ])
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
