// Play the game locally without Reddit. Data lives in memory until restart.
// Open http://localhost:4599/?user=alice, then ?user=bob for a second player.
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {basename} from 'node:path'
import {type Context, reddit, runWithContext} from '@devvit/web/server'
import {onReq} from '../server/server.ts'
import {installFakeRedis} from './fakeRedis.ts'

const PORT = 4599

installFakeRedis()
reddit.submitComment = (async (options: {text?: string}) => {
  console.log(`\n[comment that would be posted]\n${options.text}\n`)
}) as unknown as typeof reddit.submitComment
reddit.subscribeToCurrentSubreddit = async () => {
  console.log('[would join the subreddit]')
}

createServer(async (req, rsp) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (url.pathname.startsWith('/api/')) {
    const name = /user=(\w+)/.exec(req.headers.cookie ?? '')?.[1] ?? 'you'
    const context = {userId: `t2_${name}`, username: name, postId: 't3_local'}
    await runWithContext(context as unknown as Context, () => onReq(req, rsp))
    return
  }
  // basename() keeps requests inside public/.
  const file = basename(url.pathname) || 'game.html'
  const body = await readFile(`public/${file}`).catch(() => undefined)
  if (!body) {
    rsp.writeHead(404).end()
    return
  }
  const user = url.searchParams.get('user')?.replace(/\W/g, '')
  if (user) rsp.setHeader('Set-Cookie', `user=${user}; Path=/`)
  rsp.setHeader(
    'Content-Type',
    file.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8',
  )
  rsp.end(body)
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Preview: http://localhost:${PORT}/?user=alice  (Ctrl+C stops)`)
})
