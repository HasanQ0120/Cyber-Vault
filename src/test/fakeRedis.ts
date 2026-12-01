// In-memory stand-in for Devvit Redis, for tests and the local preview.
import {redis} from '@devvit/web/server'

export const store = new Map<string, string>()
export const hashes = new Map<string, Map<string, string>>()
export const scores = new Map<string, Map<string, number>>()

export function clearRedis(): void {
  store.clear()
  hashes.clear()
  scores.clear()
}

/** Highest score first. */
function ranked(key: string) {
  return [...(scores.get(key) ?? [])]
    .map(([member, score]) => ({member, score}))
    .sort((a, b) => b.score - a.score)
}

function hash(key: string): Map<string, string> {
  const found = hashes.get(key) ?? new Map<string, string>()
  hashes.set(key, found)
  return found
}

export function installFakeRedis(): void {
  redis.get = async key => store.get(key)
  redis.set = async (key, value, options) => {
    if (!options?.nx || !store.has(key)) store.set(key, value)
    return 'OK'
  }
  redis.del = async key => void store.delete(key)
  redis.expire = async () => {}
  redis.zRange = async (key, start, stop) =>
    ranked(key).slice(Number(start), Number(stop) + 1)
  redis.zScore = async (key, member) => scores.get(key)?.get(member)
  redis.zRank = async (key, member) => {
    const at = ranked(key)
      .reverse()
      .findIndex(row => row.member === member)
    return at < 0 ? undefined : at
  }
  redis.zCard = async key => scores.get(key)?.size ?? 0
  redis.hSet = async (key, fields) => {
    for (const [field, value] of Object.entries(fields)) {
      hash(key).set(field, value)
    }
    return 1
  }
  redis.hSetNX = async (key, field, value) => {
    if (hash(key).has(field)) return 0
    hash(key).set(field, value)
    return 1
  }
  redis.hGet = async (key, field) => hashes.get(key)?.get(field)
  redis.hGetAll = async key => Object.fromEntries(hashes.get(key) ?? [])
  redis.hLen = async key => hashes.get(key)?.size ?? 0

  redis.watch = async () => {
    const queued: (() => unknown)[] = []
    const queue = (write: () => unknown) => {
      queued.push(write)
      return tx
    }
    const tx = {
      unwatch: async () => tx,
      multi: async () => {},
      expire: async () => tx,
      set: async (key: string, value: string) =>
        queue(() => store.set(key, value)),
      incrBy: async (key: string, by: number) =>
        queue(() => store.set(key, `${Number(store.get(key) ?? 0) + by}`)),
      hSet: async (key: string, fields: {[field: string]: string}) =>
        queue(() => void redis.hSet(key, fields)),
      zAdd: async (key: string, z: {member: string; score: number}) =>
        queue(() =>
          scores.set(
            key,
            (scores.get(key) ?? new Map()).set(z.member, z.score),
          ),
        ),
      exec: async () => queued.map(write => write()),
    }
    return tx as unknown as Awaited<ReturnType<typeof redis.watch>>
  }
}
