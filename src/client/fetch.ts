import type {Endpoint, ErrorRsp} from '../shared/api.ts'

/** GET without a body, POST with one. Throws with a readable message. */
export async function api<T>(endpoint: Endpoint, body?: object): Promise<T> {
  const rsp = await fetch(
    `/${endpoint}`,
    body && {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(body),
    },
  )
  if (!rsp.ok) {
    const err = (await rsp.json().catch(() => undefined)) as
      | ErrorRsp
      | undefined
    throw Error(err?.error ?? `HTTP ${rsp.status}`)
  }
  return (await rsp.json()) as T
}
