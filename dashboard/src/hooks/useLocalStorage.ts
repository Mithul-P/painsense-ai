import { useCallback, useEffect, useState } from 'react'

const EVENT = 'painsense-storage'

function read<T>(key: string, initial: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? initial : (JSON.parse(raw) as T)
  } catch {
    return initial
  }
}

/** useState that survives a reload (nurse name, theme, sound preference).
 *  Every component using the same key stays in step: a change in one (the
 *  nurse typing their name in an alert) shows at once in another (the header). */
export function useLocalStorage<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => read(key, initial))

  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent<string>).detail === key) setValue(read(key, initial))
    }
    window.addEventListener(EVENT, on)
    return () => window.removeEventListener(EVENT, on)
    // `initial` is only the fallback for a missing key; it never changes per key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const set = useCallback(
    (v: T) => {
      setValue(v)
      try {
        localStorage.setItem(key, JSON.stringify(v))
      } catch {
        /* private mode or storage full: keep it in memory only */
      }
      window.dispatchEvent(new CustomEvent(EVENT, { detail: key }))
    },
    [key],
  )
  return [value, set]
}
