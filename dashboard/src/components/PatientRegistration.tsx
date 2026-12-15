import { useState, type FormEvent } from 'react'
import { Plus, UserRoundPlus, KeyRound, ShieldCheck } from 'lucide-react'
import { apiRequest, fieldClass, actionClass } from './AuthGate'
import type { Patient } from '../types'

export function PatientRegistration() {
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [saved, setSaved] = useState<Patient | null>(null)
  const [complete, setComplete] = useState(false)
  const [existing, setExisting] = useState(false)
  const [patients, setPatients] = useState<Patient[]>([])
  async function openExisting() {
    setSaved(null); setComplete(false); setMessage(''); setExisting(true); setShow(true)
    try { setPatients(await apiRequest<Patient[]>('/api/patients')) }
    catch { setMessage('Could not load registered patients.') }
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = Object.fromEntries(new FormData(form))
    setBusy(true); setMessage('')
    try {
      let patient = saved
      if (!patient && existing) {
        patient = patients.find(p => p.patient_id === data.patient_id) ?? null
        if (!patient) throw new Error('Select a registered patient.')
      }
      if (!patient) {
        patient = await apiRequest<Patient>('/api/patients', { name: data.name, bed: data.bed, condition: data.condition, language: data.language, patient_id: 'bed-' + crypto.randomUUID().slice(0, 12) })
      }
      setSaved(patient)
      await apiRequest('/api/patients/' + encodeURIComponent(patient.patient_id) + '/account', { email: data.email, password: data.password })
      setComplete(true); form.reset(); setShow(false)
    } catch (err) { setMessage(err instanceof Error ? err.message : 'Registration failed') }
    finally { setBusy(false) }
  }
  return (
    <section className="admission-panel clinical-card mb-5 rounded-2xl border border-line bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3"><span className="rounded-2xl bg-raised p-3 text-accent-text"><UserRoundPlus size={23}/></span><div><h2 className="font-semibold">Admit &amp; connect</h2><p className="text-sm text-secondary">Patient admission and private bedside access.</p></div></div>
        <div className="flex flex-wrap gap-2"><button type="button" className="rounded-xl border border-line px-3 py-2 text-sm" onClick={() => void openExisting()}><KeyRound size={15} className="mr-1 inline"/>Existing patient access</button><button type="button" className={actionClass} aria-expanded={show} onClick={() => { setShow(!show); setSaved(null); setExisting(false); setComplete(false); setMessage('') }}><span className="flex items-center gap-2"><Plus size={17}/>{show ? 'Close form' : 'Admit patient'}</span></button></div>
      </div>
      {complete && saved && <div className="mt-4 rounded-xl border border-line bg-raised p-4 text-sm" role="status"><strong className="text-accent-text">Bedside access ready for {saved.name}</strong><p className="mt-1 text-secondary">Open the bedside portal and sign in using the patient email and password you just set. No caregiver credentials needed.</p></div>}
      {show && <form onSubmit={submit} className="mt-5 grid gap-4 border-t border-line pt-5 sm:grid-cols-2">
        {!saved && !existing && <><h3 className="sm:col-span-2 text-xs font-semibold uppercase tracking-wider text-accent-text">01 · Care profile</h3>
        <label className="grid gap-1 text-sm">Patient name or demo alias<input name="name" required maxLength={80} className={fieldClass}/></label>
        <label className="grid gap-1 text-sm">Ward and bed<input name="bed" required maxLength={80} className={fieldClass}/></label>
        <label className="grid gap-1 text-sm">Condition<select name="condition" className={fieldClass}><option value="stroke">Stroke</option><option value="dementia">Dementia</option><option value="autism">Autism</option><option value="icu">ICU</option><option value="other">Other</option></select></label>
        <label className="grid gap-1 text-sm">Preferred language<select name="language" className={fieldClass}><option value="en">English</option><option value="ta">Tamil</option><option value="hi">Hindi</option></select></label></>}
        {existing && !saved && <label className="grid gap-1 text-sm sm:col-span-2">Registered patient<select required name="patient_id" className={fieldClass}><option value="">Choose patient</option>{patients.map(p => <option key={p.patient_id} value={p.patient_id}>{p.name} · {p.bed}</option>)}</select></label>}
        {saved && <p className="sm:col-span-2 text-sm text-secondary">Profile saved: {saved.name}. Complete bedside access below.</p>}
        <h3 className="sm:col-span-2 text-xs font-semibold uppercase tracking-wider text-accent-text">02 · Private bedside access</h3>
        <label className="grid gap-1 text-sm">Patient login email<input name="email" type="email" required maxLength={254} autoComplete="off" className={fieldClass}/></label>
        <label className="grid gap-1 text-sm">Patient password (12+ characters)<input name="password" type="password" required minLength={12} maxLength={128} autoComplete="new-password" className={fieldClass}/></label>
        <p className="sm:col-span-2 text-xs text-secondary"><ShieldCheck size={16} className="mr-1 inline"/>Patient accounts can access only their assigned bedside. Use fictional details for demonstrations.</p>
        {message && <p role="alert" className="text-attention-text sm:col-span-2">{message}</p>}
        <button className={actionClass} disabled={busy}>{busy ? 'Saving…' : saved || existing ? 'Create bedside access' : 'Admit & create access'}</button>
      </form>}
    </section>
  )
}
