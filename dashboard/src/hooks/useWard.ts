import { useCallback, useEffect, useMemo, useReducer, useState } from 'react'
import type { Backend, ConnectionState } from '../api/backend'
import { createLiveBackend } from '../api/live'
import { BACKEND_URL } from '../lib/config'
import { MockBackend } from '../mock/mockBackend'
import { initialWardState, wardReducer } from '../state/ward'
import type { Outcome } from '../types'

export type Mode = 'live' | 'sample'

// Owns the connection and the ward state: the real backend, or sample patients
// that run in this browser. It never switches by itself, because sample
// patients that look like real ones would hide that nobody is being watched.
export function useWard(mode: Mode) {
  const [conn, setConn] = useState<ConnectionState>({ kind: 'connecting' })
  const [state, dispatch] = useReducer(wardReducer, initialWardState)
  const backend: Backend = useMemo(() => (mode === 'sample' ? new MockBackend() : createLiveBackend(BACKEND_URL)), [mode])

  useEffect(() => {
    dispatch({ type: 'reset' })
    return backend.connect(dispatch, setConn)
  }, [backend])

  // Once connected, load past alerts. The snapshot lists open ones only.
  useEffect(() => {
    if (conn.kind !== 'live' && conn.kind !== 'mock') return
    let cancelled = false
    backend
      .getAlerts({ limit: 100 })
      .then((alerts) => !cancelled && dispatch({ type: 'history', alerts }))
      .catch(() => {
        /* the live ward still works without it */
      })
    return () => {
      cancelled = true
    }
  }, [backend, conn.kind])

  const ack = useCallback(
    async (alertId: string, ackedBy: string) => {
      const alert = await backend.ack(alertId, ackedBy)
      // Apply the REST response right away; the broadcast alert_ack that
      // follows is idempotent, so the queue never waits on the socket.
      if (alert.status === 'acked' && alert.acked_at) {
        dispatch({ type: 'alert_ack', alert_id: alert.alert_id, acked_at: alert.acked_at, acked_by: alert.acked_by ?? ackedBy })
      }
      return alert
    },
    [backend],
  )

  const recordOutcome = useCallback(
    async (alertId: string, outcome: Outcome) => {
      const alert = await backend.outcome(alertId, outcome)
      dispatch({ type: 'alert_update', alert })
      return alert
    },
    [backend],
  )

  return { state, conn, backend, ack, recordOutcome }
}
