import { useEffect, useState } from 'react'
import { apiRequest } from '../api/request'
import { Button } from './Button'

interface Status {
  storage: string
  gemini_configured: boolean
  elevenlabs_configured: boolean
  adaption_configured: boolean
  verified_integrations: Record<string, boolean>
  adaption_progress: Record<string, string>
}

const SERVICES = [
  ['gemini', 'Gemini', 'writes the reason', 'gemini_configured'],
  ['elevenlabs_en', 'ElevenLabs, English', 'speaks the alert', 'elevenlabs_configured'],
  ['elevenlabs_ta', 'ElevenLabs, Tamil', 'asks the patient', 'elevenlabs_configured'],
  ['elevenlabs_hi', 'ElevenLabs, Hindi', 'asks the patient', 'elevenlabs_configured'],
  ['adaption', 'Adaption', 'training only, never decides an alert', 'adaption_configured'],
] as const

const STORAGE: Record<string, string> = { sqlite: 'saved on this computer', firestore: 'saved in Firebase', memory: 'not saved: lost when the backend stops' }

// For the team, not for nurses: are the AI keys set, and do they really work?
export function IntegrationPanel() {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<Status | null>(null)
  const [testing, setTesting] = useState('')

  const refresh = () => apiRequest<Status>('/api/status').then(setStatus, () => setStatus(null))
  useEffect(() => {
    if (open) void refresh()
  }, [open])

  const test = async (id: string) => {
    setTesting(id)
    await apiRequest(`/api/integrations/check/${id}`, {}).catch(() => {})
    await refresh()
    setTesting('')
  }

  return (
    <details className="rounded-2xl bg-card p-5 ring-1 ring-line" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-lg font-semibold">AI services</summary>
      {!status ? (
        <p className="mt-4 text-secondary">The backend gives no answer.</p>
      ) : (
        <>
          <p className="mt-2 text-[15px] text-secondary">
            Patients and alerts are {STORAGE[status.storage] ?? status.storage}. A test sends a made-up sentence and may use a little of your free quota.
          </p>
          <ul className="mt-3">
            {SERVICES.map(([id, name, job, key]) => {
              const works = status.verified_integrations[id]
              const progress = id === 'adaption' && Object.values(status.adaption_progress).join(', ')
              return (
                <li key={id} className="flex items-center gap-4 border-t border-line py-3">
                  <p className="mr-auto">
                    <span className="font-medium">{name}</span> <span className="text-secondary">{job}</span>
                    <span className={`block text-[15px] ${works === false ? 'font-medium text-pain-text' : works ? 'font-medium text-calm-text' : 'text-secondary'}`}>
                      {!status[key] ? 'No key yet' : works === undefined ? 'Key set, not tested' : works ? 'Works' : 'The test failed. Check the key and the backend log.'}
                      {progress && ` (${progress})`}
                    </span>
                  </p>
                  <Button kind="secondary" size="sm" disabled={!status[key] || testing !== ''} onClick={() => void test(id)} aria-label={`Test ${name}`}>
                    {testing === id ? 'Testing' : 'Test'}
                  </Button>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </details>
  )
}
