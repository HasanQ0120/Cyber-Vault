import {requestExpandedMode} from '@devvit/web/client'
import {
  CONTRACTS,
  Endpoint,
  type LeaderboardRsp,
  type StatsRsp,
} from '../shared/api.ts'
import {api} from './fetch.ts'

const REFRESH_MS = 15_000
const TOP_ROWS = 3 // the inline card is short

const startBtn = document.getElementById('start-btn') as HTMLButtonElement
startBtn.addEventListener('click', ev => requestExpandedMode(ev, 'game'))

async function showStats(): Promise<void> {
  const stats = document.getElementById('stats') as HTMLElement
  const top = document.getElementById('top') as HTMLElement
  const contractEl = document.getElementById('contract') as HTMLElement
  try {
    const [{players, topLoot, contract}, board] = await Promise.all([
      api<StatsRsp>(Endpoint.Stats),
      api<LeaderboardRsp>(Endpoint.Leaderboard),
    ])
    const who = players === 1 ? 'explorer has' : 'explorers have'
    const best = topLoot
      ? ` Best: ${topLoot.toLocaleString('en-US')} PTS`
      : ' No extractions yet.'
    stats.textContent = players
      ? `${players} ${who} set out today.${best}`
      : 'Nobody has set out today. Be the first!'
    const {label, note} = CONTRACTS[contract]
    contractEl.textContent =
      contract === 'standard' ? '' : `Today: ${label}. ${note}`
    top.replaceChildren(
      ...board.top.slice(0, TOP_ROWS).map(({name, loot}) => {
        const row = document.createElement('li')
        row.textContent = `u/${name}: ${loot.toLocaleString('en-US')} PTS`
        return row
      }),
    )
  } catch (err) {
    console.error(err) // decoration only; the button still works
  }
}

void showStats()
setInterval(() => {
  if (!document.hidden) void showStats()
}, REFRESH_MS)
