import { useEffect, useState } from 'react'
import { apiRequest } from './AuthGate'

interface Status { storage: string; gemini_configured: boolean; elevenlabs_configured: boolean; verified_integrations: Record<string, boolean>; adaption_configured: boolean; adaption_progress: Record<string, string> }
const providers = [['gemini', 'Gemini'], ['elevenlabs_en', 'ElevenLabs · English'], ['elevenlabs_ta', 'ElevenLabs · Tamil'], ['elevenlabs_hi', 'ElevenLabs · Hindi'], ['adaption', 'Adaption · training']] as const

export function IntegrationPanel() {
  const [status, setStatus] = useState<Status | null>(null)
  const [testing, setTesting] = useState('')
  const [message, setMessage] = useState('')
  const refresh = () => apiRequest<Status>('/api/status').then(setStatus).catch(() => setStatus(null))
  useEffect(() => { void refresh(); const timer = setInterval(refresh, 15000); return () => clearInterval(timer) }, [])
  async function check(provider: string) {
    setTesting(provider); setMessage('')
    try {
      const r = await apiRequest<{configured:boolean; verified:boolean}>('/api/integrations/check/' + provider, {})
      setMessage(r.verified ? 'Provider responded successfully to the test request.' : r.configured ? 'Provider test failed. Check key, model, quota and backend logs.' : 'Configure the API key in backend environment.')
      await refresh()
    } catch (err) { setMessage(err instanceof Error ? err.message : 'Test failed') }
    finally { setTesting('') }
  }
  return <section className="mt-6 rounded-2xl border border-line bg-card p-5">
    <h2 className="text-lg font-semibold">System integrations</h2>
    <p className="mt-1 text-sm text-secondary">Live configuration and explicit connection checks. Tests use fictional inputs and may consume API credits.</p>
    {!status ? <p className="mt-4 text-sm text-muted">Status unavailable — check backend connection.</p> : <div className="mt-4 grid gap-2">
      <p className="rounded-lg bg-raised p-3 text-sm">Storage: <strong>{status.storage}</strong></p>
      {providers.map(([id, name]) => {
        const configured = id === 'adaption' ? status.adaption_configured : id === 'gemini' ? status.gemini_configured : status.elevenlabs_configured
        const checked = status.verified_integrations?.[id]
        return <div key={id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2"><div><p className="font-medium">{name}</p><p className="text-xs text-secondary">{!configured ? 'Key not configured' : checked === true ? 'Last test passed' : checked === false ? 'Last test failed' : 'Configured · not verified'}</p></div><button type="button" disabled={!configured || Boolean(testing)} onClick={() => void check(id)} className="rounded-lg border border-line bg-raised px-3 py-2 text-sm disabled:opacity-50">{testing === id ? 'Testing…' : 'Test API'}</button></div>
      })}
      <p className="text-xs text-muted">Adaption: {status.adaption_progress?.dataset_status ? "Dataset " + status.adaption_progress.dataset_status : "dataset status not checked"}. {status.adaption_progress?.run_status ? "Run " + status.adaption_progress.run_status : "No run status retrieved"}. Offline research workflow, not a live clinical classifier.</p>
    </div>}
    {message && <p role="status" className="mt-3 text-sm text-secondary">{message}</p>}
  </section>
}
