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
  '⚠ Hazard nearby!',
  '💾 Data this way!',
  '✅ Safe path here',
] as const
/** Hazard markers are shown as a danger zone, never as an exact square. */
export const HAZARD_PIN = 0
export const PIN_CAP = 15 // newest markers kept per sector
export const GHOST_POOL = 25 // recent routes kept per sector
export const PIONEERS = 100 // first extractions each day get the bonus
export const PIONEER_BONUS = 0.15
/** Titles for today's podium: a crown for each of the top three. */
export const CROWNS = {
  1: 'Apex Explorer',
  2: 'Elite Runner',
  3: 'Vault Raider',
} as const
export type CrownRank = keyof typeof CROWNS
/** Boss Duels close at 23:45 UTC so running duels can settle before midnight. */
export const DUEL_CUTOFF_MINUTE = 23 * 60 + 45
export const DUEL_CLOSE_PCT = 0.7 // share of the target that earns the courage bonus
export const DUEL_WIN_SHARDS = 500
export const DUEL_COURAGE_SHARDS = 100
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
  surge: {label: 'DATA SURGE', note: 'Data Nodes pay 2× PTS'},
  optics: {label: 'EXTRA OPTICS', note: '3 free scans in every sector'},
  sale: {label: 'BLACK MARKET SALE', note: 'Field tools cost 50% less'},
  solar: {label: 'SOLAR BOOST', note: 'Start with 12 energy'},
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
  walker: {
    kind: 'avatar',
    label: 'Void Walker',
    price: 12_000,
    look: '#fb7185',
  },
  prime: {
    kind: 'avatar',
    label: 'Syndicate Prime',
    price: 25_000,
    look: '#f8fafc',
  },
  cyan: {kind: 'trail', label: 'Cyan', price: 0, look: '#4cc9f0'},
  emerald: {kind: 'trail', label: 'Emerald', price: 500, look: '#2dd881'},
  gold: {kind: 'trail', label: 'Solar Gold', price: 1500, look: '#ffd166'},
  crimson: {
    kind: 'trail',
    label: 'Crimson Pulse',
    price: 3500,
    look: '#f43f5e',
  },
  // Calling cards style the player's row on the leaderboard; `look` is the accent.
  grid: {kind: 'card', label: 'Standard Grid', price: 0, look: '#38bdf8'},
  matrix: {kind: 'card', label: 'Emerald Matrix', price: 750, look: '#34d399'},
  flare: {kind: 'card', label: 'Solar Flare', price: 2000, look: '#fb923c'},
  apex: {kind: 'card', label: 'Apex Obsidian', price: 5000, look: '#a78bfa'},
} as const
export type SkinId = keyof typeof SKINS
export type SkinKind = (typeof SKINS)[SkinId]['kind']
type IdsOf<K extends SkinKind> = {
  [I in SkinId]: (typeof SKINS)[I]['kind'] extends K ? I : never
}[SkinId]
export type AvatarId = IdsOf<'avatar'>
export type TrailId = IdsOf<'trail'>
export type CardId = IdsOf<'card'>

export type Mode = 'daily' | 'practice' | 'duel'
export type Tile = 'safe' | 'gold' | 'laser'
/** `door`: vault open, waiting for cash out or go deeper. */
export type Status = 'active' | 'door' | 'escaped' | 'busted'

export type Seen = {tile: Tile; near: number}

/** What a bust left behind. Never includes hazard positions. */
export type Bust = {
  distance: number
  dropped: number
  reason: 'hazard' | 'energy'
}

/** A Top-3 explorer's open challenge, as shown on its post. */
export type DuelInfo = {
  id: string
  date: string
  challenger: string
  rank: number
  /** The challenger's extracted PTS: the score to beat. */
  target: number
  avatar: AvatarId
  /** False once the 23:45 UTC cutoff (or midnight) has passed. */
  open: boolean
}

/** How a finished duel run compares with the target. */
export type DuelOutcome = {
  kind: 'won' | 'close' | 'low'
  pct: number
  /** Tech Shards awarded. */
  bonus: number
}

/** Everything the player is allowed to know about their run. */
export type Run = {
  contract: Contract
  /** Set on duel runs. */
  duelId?: string
  duel?: DuelOutcome
  /** Earned the first-100-extractions bonus. */
  pioneer?: boolean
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
  /** Hazards stepped on, as floor * 100 + tile (for ghosts). */
  hits: number[]
  /** Every position as floor * 100 + tile, for replays. */
  path: number[]
  startedAt: number
  /** Active play time: pauses over 30 seconds count as 30. */
  playMs: number
  lastAt: number
  endedAt?: number
  bust?: Bust
}

/** What other explorers left on this sector: one ghost route, fuzzy danger zones, markers. */
export type Ghosts = {
  steps: {[index: number]: TrailId}
  /** Centres of 3×3 danger zones: a hazard lies somewhere inside each. */
  zones: number[]
  pins: Pin[]
}

export type Profile = {
  shards: number
  owned: SkinId[]
  avatar: AvatarId
  trail: TrailId
  card: CardId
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
  pioneersLeft: number
  /** This post's duel, if it is a Boss Duel post. */
  duel: DuelInfo | null
  /** Top-3 extractors may challenge the subreddit. */
  challenge: {rank: number} | null
  /** A closed post points here: today's post id. */
  todayPost: string | null
  /** Who is looking, to name them on the result card. */
  username: string | null
  /** Holds a top-3 place on today's board right now. */
  crown: {rank: CrownRank} | null
}

export type Score = {
  name: string
  loot: number
  seconds: number
  streak: number
  trail: TrailId
  avatar: AvatarId
  card: CardId
  pioneer: boolean
}
export type LeaderboardRsp = {
  date: string
  top: Score[]
  /** The viewing player, to highlight their row. */
  you: string | null
}
export type ChampionRsp = {name: string; avatar: AvatarId; path: number[]}
export type ShareRsp = {shared: true}
export type ChallengeRsp = {post: string}
export type StatsRsp = {
  date: string
  players: number
  topLoot: number
  contract: Contract
  pioneersLeft: number
  duel: DuelInfo | null
  /** Final standings of a closed day, for the duel card. */
  todayPost: string | null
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
  Challenge: 'api/challenge',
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
  [Endpoint.Challenge]: 'POST',
  [Endpoint.Pin]: 'POST',
  [Endpoint.Stats]: 'GET',
  [Endpoint.OnAppInstall]: 'POST',
  [Endpoint.OnMenuNewPost]: 'POST',
  [Endpoint.OnDailyVault]: 'POST',
} as const satisfies {[endpoint: string]: 'GET' | 'POST'}
