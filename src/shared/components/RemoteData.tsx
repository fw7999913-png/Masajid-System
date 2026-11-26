import { useEffect, useState, type ReactNode } from 'react'
import { api, ApiError, errorMessage } from '../lib/api'

type Result<T> = { data: T } | { error: unknown }
export function RemoteData<T>({ path, children, missing }: {
  path: string; children: (data: T) => ReactNode; missing?: ReactNode
}) {
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<Result<T>>()
  useEffect(() => {
    const controller = new AbortController()
    api<T>(path, 'GET', undefined, controller.signal).then(
      data => { if (!controller.signal.aborted) setResult({ data }) },
      error => { if (!controller.signal.aborted) setResult({ error }) },
    )
    return () => controller.abort()
  }, [path, attempt])
  if (!result) return <p role="status">جارٍ تحميل البيانات…</p>
  if ('data' in result) return children(result.data)
  if (missing && result.error instanceof ApiError && [400,404].includes(result.error.status)) return missing
  return <section role="alert"><p>{errorMessage(result.error)}</p>
    <button className="button-link" onClick={() => { setResult(undefined); setAttempt(attempt + 1) }}>إعادة المحاولة</button></section>
}
