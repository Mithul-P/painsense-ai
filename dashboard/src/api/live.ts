import { backendAsset, wsUrl } from '../lib/config'
import type { Backend } from './backend'
import { createRestClient } from './rest'
import { openDashboardSocket } from './socket'

export function createLiveBackend(base: string, opts: { onUnreachable?: () => void } = {}): Backend {
  const rest = createRestClient(base)
  return {
    connect(onMessage, onState) {
      return openDashboardSocket({
        url: wsUrl('/ws/dashboard', base),
        onMessage,
        onState,
        // Two failed attempts in a row before the first successful open
        // means the backend is most likely not running at all.
        onFailedAttempt: (n) => {
          if (n === 2) opts.onUnreachable?.()
        },
      })
    },
    getPatients: rest.getPatients,
    getAlerts: rest.getAlerts,
    ack: rest.ack,
    outcome: rest.outcome,
    getHandover: rest.getHandover,
    audioSrc: (u) => backendAsset(u, base),
  }
}
