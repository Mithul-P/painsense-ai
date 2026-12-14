import { useEffect, useState } from 'react'

// Two screens only: the ward ("#/") and one patient ("#/patient/bed-01").
// A hash route keeps the browser Back button working with no router library
// and no server rewrite rules on Vercel.

export function useHashRoute(): { patientId: string | null } {
  const read = () => {
    const m = window.location.hash.match(/^#\/patient\/([^/?#]+)/)
    return m ? decodeURIComponent(m[1]) : null
  }
  const [patientId, setPatientId] = useState(read)
  useEffect(() => {
    const on = () => setPatientId(read())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return { patientId }
}

export const patientHref = (id: string) => `#/patient/${encodeURIComponent(id)}`
export const wardHref = '#/'
