// The Devvit CLI treats "game.html?view=x" as a file name, so each view gets its own copy of game.html.
const fs = require('node:fs')
for (const view of ['scores', 'gear', 'duel'])
  fs.copyFileSync('public/game.html', `public/${view}.html`)
