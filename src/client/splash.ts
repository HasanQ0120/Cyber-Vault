import {requestExpandedMode} from '@devvit/web/client'
import {Endpoint, type StatsRsp} from '../shared/api.ts'
import {api} from './fetch.ts'

const REFRESH_MS = 15_000

const startBtn = document.getElementById('start-btn') as HTMLButtonElement
startBtn.addEventListener('click', ev => requestExpandedMode(ev, 'game'))

async function showStats(): Promise<void> {
  const stats = document.getElementById('stats') as HTMLElement
  try {
    const {players, topLoot} = await api<StatsRsp>(Endpoint.Stats)
    const thieves = players === 1 ? 'explorer has' : 'explorers have'
    const haul = topLoot
      ? ` Best: ${topLoot.toLocaleString('en-US')} PTS`
      : ' No extractions yet.'
    stats.textContent = players
      ? `${players} ${thieves} set out today.${haul}`
      : 'Nobody has set out today. Be the first!'
  } catch (err) {
    console.error(err) // stats are decoration; the button still works
  }
}

void showStats()
setInterval(() => {
  if (!document.hidden) void showStats()
}, REFRESH_MS)
