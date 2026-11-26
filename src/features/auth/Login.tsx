import { useEffect, useState, type FormEvent } from 'react'
import { api, errorMessage } from '../../shared/lib/api'
import type { Person } from '../../../shared/projects'

export function Login({ onLogin }: { onLogin: (user: Person) => void }) {
  useEffect(() => { document.title = 'تسجيل الدخول | مساجد' }, [])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setPending(true)
    setError('')
    try {
      await api('login', 'POST', { login: form.get('login'), password: form.get('password') })
      onLogin(await api<Person>('session'))
    } catch (err) { setError(errorMessage(err)) }
    finally { setPending(false) }
  }
  return <form className="detail-panel project-form login-form" onSubmit={submit}>
    <h1>تسجيل الدخول</h1>
    <label>اسم الدخول<input name="login" dir="ltr" autoComplete="username" required maxLength={64} /></label>
    <label>كلمة المرور<input name="password" type="password" dir="ltr" autoComplete="current-password" required /></label>
    {error && <p role="alert">{error}</p>}
    <button className="button-link" disabled={pending}>{pending ? 'جارٍ الدخول…' : 'دخول'}</button>
  </form>
}
