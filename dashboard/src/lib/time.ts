/** "4 s", "2 min 05 s", "1 h 12 min". Used for "time since" and response times. */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  if (total < 60) return `${total} s`
  const min = Math.floor(total / 60)
  const sec = total % 60
  if (min < 60) return `${min} min ${String(sec).padStart(2, '0')} s`
  const h = Math.floor(min / 60)
  return `${h} h ${String(min % 60).padStart(2, '0')} min`
}

export function since(iso: string, now: number): string {
  return formatDuration(now - Date.parse(iso))
}

/** Response time of an acknowledged alert: acked_at - created_at. */
export function responseTime(createdAt: string, ackedAt: string | null): string | null {
  if (!ackedAt) return null
  return formatDuration(Date.parse(ackedAt) - Date.parse(createdAt))
}

export function clockTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
