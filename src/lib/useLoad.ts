import { useCallback, useEffect, useState } from 'react'

export function useLoad<T>(fn: () => Promise<T>) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  const reload = useCallback(() => fn().then(d => { setData(d); setError('') }, e => setError(e.message)), [])
  useEffect(() => { void reload() }, [reload])
  return { data, error, reload }
}
export function must<T>(r: { data: T; error: { message: string } | null }): NonNullable<T> {
  if (r.error) throw new Error(r.error.message)
  return r.data as NonNullable<T>
}
