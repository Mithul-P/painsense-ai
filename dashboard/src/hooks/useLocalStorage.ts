import { useCallback, useState } from 'react'

/** useState that survives a reload (nurse name, theme, sound preference). */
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
    },
    [key],
  )
  return [value, set]
}
