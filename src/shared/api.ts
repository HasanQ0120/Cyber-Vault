export const SIZE = 7
export const ENTRANCE = 45 // bottom row, middle column
export const FLOORS = 3
export const SCANS = 2 // free per floor, not carried over
export const SYNDICATE_TARGET = 50_000 // escaped loot per day, whole subreddit
export const SYNDICATE_BONUS = 0.25

/** Winner's pin: fixed phrases only, so there is no free text to moderate. */
export const PIN_MESSAGES = [
  '⚠ Laser left!',
  '⚠ Laser right!',
  '⚠ Laser ahead!',
  '💰 Treat this way!',
  '✅ Safe path here',
] as const
export type Pin = {tile: number; name: string; message: number}

/** Black market: paid from the current run's loot. */
export const ITEMS = {
  scan: {label: '🔍 +1 scan', price: 500},
  cell: {label: '🔋 +3 moves', price: 1000},
  shield: {label: '🛡 EMP shield', price: 1500},
} as const
export type Item = keyof typeof ITEMS

/** Cosmetics only: paid from lifetime banked cash. */
export const SKINS = {
  rookie: {kind: 'avatar', label: 'Rookie Runner', price: 0, look: '🥷'},
  phantom: {kind: 'avatar', label: 'Neon Phantom', price: 10_000, look: '👾'},
  cipher: {kind: 'avatar', label: 'Golden Cipher', price: 35_000, look: '🕵️'},
  obsidian: {
    kind: 'avatar',
    label: 'Obsidian Ghost',
    price: 100_000,
    look: '👻',
  },
  cyan: {kind: 'trail', label: 'Default Cyan', price: 0, look: '#4cc9f0'},
  emerald: {
    kind: 'trail',
    label: 'Emerald Glitch',
    price: 5000,
    look: '#2dd881',
  },
  gold: {kind: 'trail', label: 'Royal Gold', price: 20_000, look: '#ffd166'},
} as const
export type SkinId = keyof typeof SKINS
export type AvatarId = {
  [K in SkinId]: (typeof SKINS)[K]['kind'] extends 'avatar' ? K : never
}[SkinId]
export type TrailId = Exclude<SkinId, AvatarId>

export function diagonals(i: number): number[] {
  const col = i % SIZE
  return [-SIZE - 1, -SIZE + 1, SIZE - 1, SIZE + 1]
    .map(offset => i + offset)
    .filter(n => n >= 0 && n < SIZE * SIZE && Math.abs((n % SIZE) - col) === 1)
}

export type Mode = 'daily' | 'practice'
export type Tile = 'safe' | 'gold' | 'laser' | 'fever'
/** `door`: vault open, waiting for cash out or go deeper. */
export type Status = 'active' | 'door' | 'escaped' | 'busted'

/**
 * `diag` (gold only): is any diagonal neighbour a laser?
 * `won` (fever only): did the gamble double the bag?
 */
export type Seen = {tile: Tile; near: number; diag?: boolean; won?: boolean}

/** What a bust left behind. The floor's lasers are shown only afterwards. */
export type Bust = {distance: number; dropped: number; lasers: number[]}

/** Everything the player is allowed to know about their run. */
export type Run = {
  floor: number
  pos: number
  door: number
  energy: number
  loot: number
  streak: number
  scans: number
  shield: boolean
  cellUsed: boolean
  /** Tiles checked from a distance on this floor; true = laser. */
  scanned: {[index: number]: boolean}
  /** Gold and the fever tile are public from the start of a floor. */
  gold: number[]
  fever: number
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
  bank: number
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
export type JoinRsp = {joined: true}
export type StatsRsp = {players: number; topLoot: number}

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
  Join: 'api/join',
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
  [Endpoint.Join]: 'POST',
  [Endpoint.Stats]: 'GET',
  [Endpoint.OnAppInstall]: 'POST',
  [Endpoint.OnMenuNewPost]: 'POST',
  [Endpoint.OnDailyVault]: 'POST',
} as const satisfies {[endpoint: string]: 'GET' | 'POST'}
