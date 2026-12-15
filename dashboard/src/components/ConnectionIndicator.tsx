import type { ConnectionState } from '../api/backend'

// Connection to the backend, as a shape + words: a filled dot when live,
// a hollow ring otherwise, so it never relies on colour alone.
export function ConnectionIndicator({ conn, now }: { conn: ConnectionState; now: number }) {
  let label: string
  switch (conn.kind) {
    case 'live':
      label = 'Live'
      break
    case 'connecting':
      label = 'Connecting'
      break
    case 'reconnecting': {
      const s = Math.max(0, Math.ceil((conn.retryAt - now) / 1000))
      label = s > 0 ? `Reconnecting in ${s} s` : 'Reconnecting'
      break
    }
    case 'mock':
      label = 'Demo'
      break
  }
  const live = conn.kind === 'live'
  return (
    <span role="status" className="inline-flex h-11 items-center gap-2 px-2 text-[15px] whitespace-nowrap text-on-bar-2">
      <span aria-hidden="true" className={`size-2.5 rounded-full ${live ? 'bg-calm' : 'ring-2 ring-brand ring-inset'}`} />
      {label}
    </span>
  )
}
