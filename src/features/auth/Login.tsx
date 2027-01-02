import { useEffect, useState, type FormEvent } from 'react'
import associationLogo from '../../assets/association-logo.png'
import { api, errorMessage } from '../../shared/lib/api'
import type { Person } from '../../../shared/projects'

export function Login({ onLogin }: { onLogin: (user: Person) => void }) {
  useEffect(() => { document.title = 'تسجيل الدخول | جمعية عمارة بيوت الله' }, [])
  const [pending, setPending] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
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
    <div className="login-brand">
      <img className="login-logo" src={associationLogo} alt="شعار جمعية عمارة بيوت الله" width={92} height={92} />
      <p className="eyebrow">جمعية عمارة بيوت الله — نظام مساجد</p>
      <h1>تسجيل الدخول</h1>
      <p className="muted-line">أدخل اسم الدخول ورمز الدخول (4 أرقام) للوصول إلى المشاريع والمتابعة الميدانية.</p>
    </div>
    <label>
      اسم الدخول
      <input name="login" dir="ltr" autoComplete="username" placeholder="مثال: admin أو supervisor1" required maxLength={64} />
    </label>
    <div className="field-group">
      <label htmlFor="login-password">رمز الدخول (4 أرقام)</label>
      <div className="password-input-wrap">
        <input
          id="login-password"
          name="password"
          type={showPassword ? 'text' : 'password'}
          dir="ltr"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="current-password"
          required
        />
        <button
          type="button"
          className="password-toggle-btn"
          aria-pressed={showPassword}
          onClick={() => setShowPassword((v) => !v)}
        >
          {showPassword ? 'إخفاء' : 'إظهار'}
        </button>
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
    <button className="button-link" disabled={pending}>{pending ? 'جارٍ الدخول…' : 'دخول'}</button>
  </form>
}
