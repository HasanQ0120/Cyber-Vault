// In-memory stand-in for Devvit Redis, for tests and the local preview.
// Like the real thing, a transaction aborts if a watched key changed.
import {redis} from '@devvit/web/server'

export const store = new Map<string, string>()
export const hashes = new Map<string, Map<string, string>>()
export const scores = new Map<string, Map<string, number>>()
/** Bumped on every write; a transaction compares it to what it saw. */
const versions = new Map<string, number>()

export function clearRedis(): void {
  store.clear()
  hashes.clear()
  scores.clear()
  versions.clear()
}

const bump = (key: string): void => void versions.set(key, version(key) + 1)
const version = (key: string): number => versions.get(key) ?? 0

/** Lowest score first, like a real sorted set. */
function ranked(key: string) {
  return [...(scores.get(key) ?? [])]
    .map(([member, score]) => ({member, score}))
    .sort((a, b) => a.score - b.score || a.member.localeCompare(b.member))
}

function hash(key: string): Map<string, string> {
  const found = hashes.get(key) ?? new Map<string, string>()
  hashes.set(key, found)
  return found
}

function put(key: string, member: string, score: number): void {
  scores.set(key, (scores.get(key) ?? new Map()).set(member, score))
  bump(key)
}

export function installFakeRedis(): void {
  redis.get = async key => store.get(key)
  redis.set = async (key, value, options) => {
    if (!options?.nx || !store.has(key)) {
      store.set(key, value)
      bump(key)
    }
    return 'OK'
  }
  redis.del = async key => {
    store.delete(key)
    bump(key)
  }
  redis.expire = async () => {}
  redis.incrBy = async (key, by) => {
    const next = Number(store.get(key) ?? 0) + by
    store.set(key, `${next}`)
    bump(key)
    return next
  }
  redis.zAdd = async (key, ...members) => {
    for (const {member, score} of members) put(key, member, score)
    return members.length
  }
  redis.zRange = async (key, start, stop, options) => {
    const rows = ranked(key)
    if (options?.reverse) rows.reverse()
    return rows.slice(Number(start), Number(stop) + 1)
  }
  redis.zRemRangeByRank = async (key, start, stop) => {
    const doomed = ranked(key).slice(start, stop + 1)
    for (const {member} of doomed) scores.get(key)?.delete(member)
    bump(key)
    return doomed.length
  }
  redis.zScore = async (key, member) => scores.get(key)?.get(member)
  redis.zRank = async (key, member) => {
    const at = ranked(key).findIndex(row => row.member === member)
    return at < 0 ? undefined : at
  }
  redis.zCard = async key => scores.get(key)?.size ?? 0
  redis.hSet = async (key, fields) => {
    for (const [field, value] of Object.entries(fields)) {
      hash(key).set(field, value)
    }
    bump(key)
    return 1
  }
  redis.hSetNX = async (key, field, value) => {
    if (hash(key).has(field)) return 0
    hash(key).set(field, value)
    bump(key)
    return 1
  }
  redis.hDel = async (key, fields) => {
    for (const field of fields) hashes.get(key)?.delete(field)
    bump(key)
    return fields.length
  }
  redis.hGet = async (key, field) => hashes.get(key)?.get(field)
  redis.hGetAll = async key => Object.fromEntries(hashes.get(key) ?? [])
  redis.hLen = async key => hashes.get(key)?.size ?? 0

  redis.watch = async (...keys: string[]) => {
    const seen = keys.map(key => [key, version(key)] as const)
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
        queue(() => {
          store.set(key, value)
          bump(key)
        }),
      incrBy: async (key: string, by: number) =>
        queue(() => {
          store.set(key, `${Number(store.get(key) ?? 0) + by}`)
          bump(key)
        }),
      hSet: async (key: string, fields: {[field: string]: string}) =>
        queue(() => void redis.hSet(key, fields)),
      zAdd: async (key: string, z: {member: string; score: number}) =>
        queue(() => put(key, z.member, z.score)),
      exec: async () => {
        // A watched key changed since watch(): nothing is applied.
        if (seen.some(([key, v]) => version(key) !== v)) return []
        return queued.map(write => write())
      },
    }
    return tx as unknown as Awaited<ReturnType<typeof redis.watch>>
  }
}
