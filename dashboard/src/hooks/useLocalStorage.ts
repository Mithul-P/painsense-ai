import { useCallback, useEffect, useState } from 'react'

const CHANGED = 'painsense:storage'

/** useState that survives a reload (nurse name, theme, sound preference). Every component that
 *  uses the same key sees a change at once. */
export function useLocalStorage<T>(key: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw === null ? initial : (JSON.parse(raw) as T)
    } catch {
      return initial
    }
  })
  const set = useCallback(
    (v: T) => {
      setValue(v)
      try {
        localStorage.setItem(key, JSON.stringify(v))
      } catch {
        /* private mode or storage full: keep it in memory only */
      }
      window.dispatchEvent(new CustomEvent(CHANGED, { detail: { key, value: v } }))
    },
    [key],
  )
  useEffect(() => {
    const on = (e: Event) => {
      const { key: changed, value: v } = (e as CustomEvent<{ key: string; value: T }>).detail
      if (changed === key) setValue(v)
    }
    window.addEventListener(CHANGED, on)
    return () => window.removeEventListener(CHANGED, on)
  }, [key])
  return [value, set]
}
