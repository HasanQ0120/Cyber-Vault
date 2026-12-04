# Cyber Vault: Data Recovery

A daily 7×7 puzzle game for Reddit posts. Every day a new shared grid of three underground sectors appears for the whole community. Each explorer plays it once for a score, then everyone compares on the day's leaderboard.

It is built with Devvit Web (plain TypeScript, no UI framework) and runs inside the post: a title card inline, the game in expanded view, on desktop and mobile.

## How to play

- Start at the bottom of a 7×7 sector and reach the green Exit Gate. Each step costs 1 energy.
- The number on a visited tile is how many hazards touch it (up, down, left, right). A dot means none.
- **Scan** (2 free per sector) checks a neighbouring tile without stepping on it.
- **Data Nodes** (💎) are visible from the start. Taking several in a row builds a streak, and each one scans the four tiles beside it.
- Reaching the gate gives bonus points and +8 energy. **Extract Data Safely** banks your points, or **advance** to the next sector for 2× and 3× points. Fail a sector and the unextracted data is lost.
- Spend points mid-run on field tools: extra scan, +3 energy, or an EMP shield that absorbs one hazard.
- Every sector is generated so a route to the gate can always be worked out from the clues. No guessing is required.

## Daily features

- **One scored run per player per day** (UTC), plus unlimited unscored practice runs after it.
- **Daily contract:** each day the server rolls once and saves one rule twist for everyone: Standard (about 40% of days), or Data Surge (2× node points), Extra Optics (3 scans), Black Market Sale (50% cheaper tools), Solar Boost (12 energy). Practice runs roll their own.
- **Leaderboard:** top explorers by points, with time as the tie-break (active play time, long pauses are capped).
- **Community goal:** a shared progress bar of points extracted today.
- **Pioneer bonus:** the first 100 extractions each day get +15% points.
- **Community traces:** each player sees one other explorer's route, plus fuzzy 3×3 danger zones and up to 15 preset marker tips. Exact hazard squares are never shown.
- **Tech Shards:** extracting earns shards (10% of points plus 200 per sector) that buy purely cosmetic avatars, trail colours and leaderboard calling cards.
- **Boss Duels:** a Top-3 extractor can challenge the subreddit once a day (until 23:45 UTC). The app opens a duel post; anyone except the challenger may accept it for one run on a fresh board, even if they already played the daily. Beating the challenger's PTS earns +500 Tech Shards, lifts the winner's score on the day's leaderboard (never lowering anyone's), and unlocks a one-click [DUEL WON] comment; reaching 70% earns a +100 courage bonus. Duels never change streaks, the day goal or Pioneer slots.
- **Final results at midnight:** after 00:00 UTC a day's leaderboard and duels no longer change; finishing late still pays shards and streak.
- A new post is created automatically at 00:00 UTC. Moderators can also create one from the subreddit menu.

## What the app stores

All data is in Devvit Redis, keyed by Reddit user id unless noted.

| Data                                                                                     | Lifetime                                         |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------ |
| The day's grid, contract and counters                                                    | 7 days                                           |
| A player's daily run (position, points, route)                                           | 7 days                                           |
| A Boss Duel (challenger name, rank, target PTS) and each player's duel run               | 7 days                                           |
| Practice run                                                                             | 1 hour                                           |
| Leaderboard entries (Reddit username, points, time), route replay, markers               | 7 days                                           |
| One recent route per sector for the "community trace" pool (user id inside, never shown) | 7 days                                           |
| Profile: Tech Shards, owned and equipped cosmetics, streak                               | one year after you last play (renewed each play) |

The app makes no calls to outside services and shows no ads. The game never sends hazard positions to the browser; the server checks every move.

## Permissions

- **Redis**, for the data above.
- **Reddit: submit comment as the user.** Only when a player taps "Post expedition log" after their run. The comment is built on the server from their own result (for example `[Expedition #4] u/name, SIGNAL LOST in Sector 3`) and never contains grid positions.

## Development

```
npm install
npm run test       # types, lint, unit tests, build
npm run playtest -- r/your_test_subreddit
npm run preview    # play locally with in-memory data at http://localhost:4599/?user=alice
```

- `src/server/game.ts`: the pure game rules and sector generator (with its solver).
- `src/server/profile.ts`: shards, streak, cosmetics and the expedition log.
- `src/server/db.ts`, `server.ts`: storage and the request routes.
- `src/client/`: the splash card and the game screen.
- `src/test/`: an in-memory Redis for tests and the local preview.
