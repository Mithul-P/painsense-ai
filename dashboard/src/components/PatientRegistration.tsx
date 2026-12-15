import { useState, type FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { apiRequest, fieldClass, actionClass } from './AuthGate'
import type { Patient } from '../types'

export function PatientRegistration() {
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [saved, setSaved] = useState<Patient | null>(null)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = Object.fromEntries(new FormData(form))
    setBusy(true); setMessage('')
    try {
      const patient = await apiRequest<Patient>('/api/patients', { ...data, patient_id: 'bed-' + crypto.randomUUID().slice(0, 12) })
      setSaved(patient); form.reset(); setShow(false)
    } catch (err) { setMessage(err instanceof Error ? err.message : 'Registration failed') }
    finally { setBusy(false) }
  }
  return (
    <section className="mb-5 rounded-2xl border border-line bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-semibold">Patient management</h2><p className="text-sm text-secondary">Register a patient before connecting a bedside device.</p></div><button type="button" className={actionClass} aria-expanded={show} onClick={() => setShow(!show)}><span className="flex items-center gap-2"><Plus size={17}/>{show ? 'Close form' : 'Add patient'}</span></button></div>
      {saved && <p className="mt-3 rounded-lg bg-raised p-3 text-sm text-secondary" role="status">Registered {saved.name}. Open the bedside app, sign in and select this patient. ID: {saved.patient_id}</p>}
      {show && <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">Patient name or demo alias<input name="name" required maxLength={80} className={fieldClass}/></label>
        <label className="grid gap-1 text-sm">Ward and bed<input name="bed" required maxLength={80} className={fieldClass}/></label>
        <label className="grid gap-1 text-sm">Condition<select name="condition" className={fieldClass}><option value="stroke">Stroke</option><option value="dementia">Dementia</option><option value="autism">Autism</option><option value="icu">ICU</option><option value="other">Other</option></select></label>
        <label className="grid gap-1 text-sm">Preferred language<select name="language" className={fieldClass}><option value="en">English</option><option value="ta">Tamil</option><option value="hi">Hindi</option></select></label>
        {message && <p role="alert" className="text-attention-text sm:col-span-2">{message}</p>}
        <button className={actionClass} disabled={busy}>{busy ? 'Saving…' : 'Register patient'}</button>
      </form>}
    </section>
  )
}
