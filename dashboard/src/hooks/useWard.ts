import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { Backend, ConnectionState } from '../api/backend'
import { createLiveBackend } from '../api/live'
import { BACKEND_URL, USE_MOCK } from '../lib/config'
import { MockBackend } from '../mock/mockBackend'
import { initialWardState, wardReducer } from '../state/ward'

export type Mode =
  | { kind: 'live' }
  | { kind: 'mock'; reason: 'configured' | 'unreachable' }

// Owns the connection and the ward state.
//  - VITE_USE_MOCK=true            -> mock from the start
//  - otherwise                     -> live; if the very first connection
//    attempts fail, switch to mock and say so in a banner. "Try again"
//    goes back to live.
export function useWard() {
  const [mode, setMode] = useState<Mode>(USE_MOCK ? { kind: 'mock', reason: 'configured' } : { kind: 'live' })
  const [conn, setConn] = useState<ConnectionState>({ kind: 'connecting' })
  const [state, dispatch] = useReducer(wardReducer, initialWardState)
  const modeRef = useRef(mode)
  modeRef.current = mode

  const backend: Backend = useMemo(
    () =>
      mode.kind === 'mock'
        ? new MockBackend()
        : createLiveBackend(BACKEND_URL, {
            onUnreachable: () => {
              if (modeRef.current.kind === 'live') setMode({ kind: 'mock', reason: 'unreachable' })
            },
          }),
    [mode],
  )

  useEffect(() => {
    dispatch({ type: 'reset' })
    return backend.connect(dispatch, setConn)
  }, [backend])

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

  const retryLive = useCallback(() => setMode({ kind: 'live' }), [])

  return { state, conn, mode, backend, ack, retryLive }
}
