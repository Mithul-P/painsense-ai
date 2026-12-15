import type { AckRequest, Alert, Handover, HealthResponse, Outcome, OutcomeRequest, Patient } from '../types'

// Thin fetch wrappers for the REST endpoints in CONTRACT.md section 3.
// Errors surface the FastAPI { detail } message when there is one.

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

async function request<T>(base: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(base + path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  })
  if (!res.ok) {
    let detail = res.statusText
    try {
      const body = await res.json()
      if (body && typeof body.detail === 'string') detail = body.detail
    } catch {
      /* body was not JSON */
    }
    throw new ApiError(res.status, detail || `HTTP ${res.status}`)
  }
  return (await res.json()) as T
}

export function createRestClient(base: string) {
  return {
    getPatients: () => request<Patient[]>(base, '/api/patients'),
    getAlerts: (params: { patient_id?: string; limit?: number } = {}) => {
      const q = new URLSearchParams()
      if (params.patient_id) q.set('patient_id', params.patient_id)
      q.set('limit', String(params.limit ?? 50))
      return request<Alert[]>(base, `/api/alerts?${q}`)
    },
    ack: (alertId: string, ackedBy: string) =>
      request<Alert>(base, `/api/alerts/${encodeURIComponent(alertId)}/ack`, {
        method: 'POST',
        body: JSON.stringify({ acked_by: ackedBy } satisfies AckRequest),
      }),
    outcome: (alertId: string, outcome: Outcome) =>
      request<Alert>(base, `/api/alerts/${encodeURIComponent(alertId)}/outcome`, {
        method: 'POST',
        body: JSON.stringify({ outcome } satisfies OutcomeRequest),
      }),
    health: () => request<HealthResponse>(base, '/api/health'),
    getHandover: (patientId: string, hours = 12) =>
      request<Handover>(base, `/api/patients/${encodeURIComponent(patientId)}/handover?hours=${hours}`),
  }
}
