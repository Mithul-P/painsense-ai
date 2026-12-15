import { useEffect, useState } from 'react'

// Three screens: the ward ("#/"), one patient ("#/patient/bed-01") and the demo ("#/demo").
// A hash route keeps the browser Back button working with no router library
// and no server rewrite rules on Vercel.

export function useHashRoute(): { patientId: string | null; demo: boolean } {
  const read = () => {
    const m = window.location.hash.match(/^#\/patient\/([^/?#]+)/)
    return { patientId: m ? decodeURIComponent(m[1]) : null, demo: /^#\/demo\b/.test(window.location.hash) }
  }
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const on = () => setRoute(read())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return route
}

export const patientHref = (id: string) => `#/patient/${encodeURIComponent(id)}`
export const wardHref = '#/'
export const demoHref = '#/demo'
