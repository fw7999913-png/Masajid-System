import { useEffect, useState, type ReactNode } from 'react'
import { api, ApiError, errorMessage } from '../lib/api'

type Result<T> = { path: string; data: T } | { path: string; error: unknown }
export function RemoteData<T>({ path, children, missing }: {
  path: string; children: (data: T) => ReactNode; missing?: ReactNode
}) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<Result<T>>()
  useEffect(() => {
    const controller = new AbortController()
    api<T>(path, 'GET', undefined, controller.signal).then(
      data => { if (!controller.signal.aborted) setResult({ path, data }) },
      error => { if (!controller.signal.aborted) setResult({ path, error }) },
    )
    return () => controller.abort()
  }, [path, attempt])
  if (!result || result.path !== path) return <p role="status">جارٍ تحميل البيانات…</p>
  if ('data' in result) return children(result.data)
  if (missing && result.error instanceof ApiError && [400,404].includes(result.error.status)) return missing
  return <section role="alert"><p>{errorMessage(result.error)}</p>
    <button className="button-link" onClick={() => { setResult(undefined); setAttempt(attempt + 1) }}>إعادة المحاولة</button></section>
}
