import type { ConnectionState } from '../api/backend'

// Connection to the backend, as a shape + words: a filled dot when live,
// a hollow ring otherwise, so it never relies on colour alone.
export function ConnectionIndicator({ conn, now }: { conn: ConnectionState; now: number }) {
  let label: string
  let live = false
  switch (conn.kind) {
    case 'live':
      label = 'Ward connected'
      live = true
      break
    case 'connecting':
      label = 'Connecting to ward'
      break
    case 'reconnecting': {
      const s = Math.max(0, Math.ceil((conn.retryAt - now) / 1000))
      label = s > 0 ? `Restoring ward connection in ${s} s` : 'Restoring ward connection'
      break
    }
    case 'mock':
      label = 'Demo data'
      break
  }
  return (
    <span role="status" className="inline-flex h-9 items-center gap-2 px-2 text-sm text-secondary">
      <span
        aria-hidden="true"
        className={live ? 'size-2.5 rounded-full bg-accent-text' : 'size-2.5 rounded-full ring-2 ring-muted ring-inset'}
      />
      <span className={live ? 'text-primary' : undefined}>{label}</span>
    </span>
  )
}
