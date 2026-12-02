export const SIZE = 7
export const ENTRANCE = 45 // bottom row, middle column
export const FLOORS = 3
export const SCANS = 2 // free per floor, not carried over
export const SYNDICATE_TARGET = 50_000 // PTS extracted per day, whole subreddit
export const SYNDICATE_BONUS = 0.25 // extra Tech Shards once it is reached
export const SHARD_RATE = 0.1 // of extracted PTS
export const SHARDS_PER_SECTOR = 200

/** Winner's pin: fixed phrases only, so there is no free text to moderate. */
export const PIN_MESSAGES = [
  '⚠ Hazard left!',
  '⚠ Hazard right!',
  '⚠ Hazard ahead!',
  '💾 Data this way!',
  '✅ Safe path here',
] as const
export type Pin = {tile: number; name: string; message: number}

/** Field tools: paid from the current run's loot. */
export const ITEMS = {
  scan: {label: 'Scan', price: 500},
  cell: {label: '+3 Energy', price: 1000},
  shield: {label: 'EMP Shield', price: 1500},
} as const
export type Item = keyof typeof ITEMS

/** Today's rule twist. `standard` is the plain game, shown with no banner. */
export const CONTRACTS = {
  standard: {label: 'Standard Protocol', note: ''},
  surge: {label: 'DATA SURGE', note: 'Data Nodes pay 2× PTS today'},
  optics: {label: 'EXTRA OPTICS', note: '3 free scans in every sector'},
  sale: {label: 'BLACK MARKET SALE', note: 'Field tools cost 50% less today'},
  solar: {label: 'SOLAR BOOST', note: 'Start with 12 energy today'},
} as const
export type Contract = keyof typeof CONTRACTS

export function toolPrice(item: Item, contract: Contract): number {
  const {price} = ITEMS[item]
  return contract === 'sale' ? price / 2 : price
}

/** Cosmetics only: paid with Tech Shards. */
export const SKINS = {
  rookie: {kind: 'avatar', label: 'Rookie Ranger', price: 0, look: '#38bdf8'},
  phantom: {kind: 'avatar', label: 'Neon Scout', price: 1000, look: '#f0abfc'},
  cipher: {
    kind: 'avatar',
    label: 'Cyber Architect',
    price: 3000,
    look: '#fbbf24',
  },
  obsidian: {
    kind: 'avatar',
    label: 'Quantum Ghost',
    price: 7500,
    look: '#a78bfa',
  },
  cyan: {kind: 'trail', label: 'Cyan', price: 0, look: '#4cc9f0'},
  emerald: {kind: 'trail', label: 'Emerald', price: 500, look: '#2dd881'},
  gold: {kind: 'trail', label: 'Solar Gold', price: 1500, look: '#ffd166'},
} as const
export type SkinId = keyof typeof SKINS
export type AvatarId = {
  [K in SkinId]: (typeof SKINS)[K]['kind'] extends 'avatar' ? K : never
}[SkinId]
export type TrailId = Exclude<SkinId, AvatarId>

export type Mode = 'daily' | 'practice'
export type Tile = 'safe' | 'gold' | 'laser'
/** `door`: vault open, waiting for cash out or go deeper. */
export type Status = 'active' | 'door' | 'escaped' | 'busted'

export type Seen = {tile: Tile; near: number}

/** What a bust left behind. Never includes hazard positions. */
export type Bust = {distance: number; dropped: number}

/** Everything the player is allowed to know about their run. */
export type Run = {
  contract: Contract
  floor: number
  pos: number
  door: number
  energy: number
  loot: number
  streak: number
  scans: number
  shield: boolean
  cellUsed: boolean
  /** Tiles checked from a distance (by a scan or a Data Node pulse); true = hazard. */
  scanned: {[index: number]: boolean}
  /** Data Nodes (gold) are public from the start of a sector. */
  gold: number[]
  status: Status
  /** Visited tiles on this floor; `near` = lasers on the 4 neighbours. */
  seen: {[index: number]: Seen}
  /** One emoji per outcome, no directions. */
  log: string
  /** Every position as floor * 100 + tile, for replays. */
  path: number[]
  startedAt: number
  endedAt?: number
  bust?: Bust
}

/** Other players' marks on the current floor of today's vault. */
export type Ghosts = {
  steps: {[index: number]: TrailId}
  scorched: number[]
  pins: Pin[]
}

export type Profile = {
  shards: number
  owned: SkinId[]
  avatar: AvatarId
  trail: TrailId
  streak: number
  streakShield: boolean
}

/** Every game request answers with the whole current view. */
export type View = {
  loggedIn: boolean
  /** False once this post's day is over: no new runs. */
  open: boolean
  run: Run | null
  ghosts: Ghosts
  syndicate: number
  profile: Profile
  /** Result screen only: how this escape compares with the rank above. */
  rival: string | null
  shared: boolean
  /** Escaped today and has not left a marker yet. */
  canPin: boolean
}

export type Score = {
  name: string
  loot: number
  seconds: number
  streak: number
  trail: TrailId
}
export type LeaderboardRsp = {date: string; top: Score[]}
export type ChampionRsp = {name: string; avatar: AvatarId; path: number[]}
export type ShareRsp = {shared: true}
export type StatsRsp = {
  players: number
  topLoot: number
  contract: Contract
}

/** Generic error detail for all responses. */
export type ErrorRsp = {error: string; status: number}

export type ModeReq = {mode: Mode}
export type MoveReq = {mode: Mode; to: number}
export type BuyReq = {mode: Mode; item: Item}
export type PinReq = {tile: number; message: number}
export type SkinReq = {mode: Mode; skin: SkinId}

export type Endpoint = (typeof Endpoint)[keyof typeof Endpoint]
export const Endpoint = {
  State: 'api/state',
  Start: 'api/start',
  Move: 'api/move',
  Scan: 'api/scan',
  Buy: 'api/buy',
  CashOut: 'api/cashout',
  Deeper: 'api/deeper',
  Skin: 'api/skin',
  Share: 'api/share',
  Leaderboard: 'api/leaderboard',
  Champion: 'api/champion',
  Pin: 'api/pin',
  Stats: 'api/stats',
  OnAppInstall: 'internal/on/app/install',
  OnMenuNewPost: 'internal/on/menu/new-post',
  OnDailyVault: 'internal/scheduler/daily-vault',
} as const

export const EndpointMethod = {
  [Endpoint.State]: 'GET',
  [Endpoint.Start]: 'POST',
  [Endpoint.Move]: 'POST',
  [Endpoint.Scan]: 'POST',
  [Endpoint.Buy]: 'POST',
  [Endpoint.CashOut]: 'POST',
  [Endpoint.Deeper]: 'POST',
  [Endpoint.Skin]: 'POST',
  [Endpoint.Share]: 'POST',
  [Endpoint.Leaderboard]: 'GET',
  [Endpoint.Champion]: 'GET',
  [Endpoint.Pin]: 'POST',
  [Endpoint.Stats]: 'GET',
  [Endpoint.OnAppInstall]: 'POST',
  [Endpoint.OnMenuNewPost]: 'POST',
  [Endpoint.OnDailyVault]: 'POST',
} as const satisfies {[endpoint: string]: 'GET' | 'POST'}
