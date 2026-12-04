import type {Endpoint, ErrorRsp} from '../shared/api.ts'

const TIMEOUT_MS = 15_000

/** GET without a body, POST with one. Throws with a readable message. */
export async function api<T>(endpoint: Endpoint, body?: object): Promise<T> {
  let rsp: Response
  try {
    rsp = await fetch(`/${endpoint}`, {
      ...(body && {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body),
      }),
      // A request that never answers must not freeze the game.
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw Error('Connection problem. Please try again.')
  }
  if (!rsp.ok) {
    const err = (await rsp.json().catch(() => undefined)) as
      | ErrorRsp
      | undefined
    throw Error(err?.error ?? `HTTP ${rsp.status}`)
  }
  try {
    return (await rsp.json()) as T
  } catch {
    throw Error('Unexpected reply from the server.')
  }
}
