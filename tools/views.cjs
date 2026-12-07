// The Devvit CLI treats "game.html?view=x" as a file name, so each view gets its own copy of game.html.
const fs = require('node:fs')
const page = fs.readFileSync('public/game.html', 'utf8')
// The copies must differ or Devvit drops them as duplicates. The marker goes inside <head>:
// the CLI re-serializes HTML before hashing and discards anything outside <html>.
for (const view of ['scores', 'gear', 'duel'])
  fs.writeFileSync(
    `public/${view}.html`,
    page.replace('</head>', `<meta name="view" content="${view}"></head>`),
  )
