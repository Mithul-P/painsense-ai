import { BACKEND_URL } from '../lib/config'

/** One call to the backend, for the parts that exist only there: sign-in, adding patients, key tests. */
export async function apiRequest<T>(path: string, body?: object, method = body ? 'POST' : 'GET'): Promise<T> {
  const res = await fetch(BACKEND_URL + path, {
    method,
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!res.ok) {
    const { detail } = (await res.json().catch(() => ({}))) as { detail?: unknown }
    throw new Error(typeof detail === 'string' ? detail : 'Please check what you typed.')
  }
  return (await res.json()) as T
}
