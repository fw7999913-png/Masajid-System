import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router'
import type { FileChoice, Person } from '../../../../shared/projects'
import { api, errorMessage } from '../../../shared/lib/api'

export function CreateProject({ user, files }: { user: Person; files: FileChoice[] }) {
  useEffect(() => { document.title = 'إنشاء مشروع | مساجد' }, [])
  const navigate = useNavigate()
  const [shared, setShared] = useState(false)
  const [others, setOthers] = useState<string[]>([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const owners = new Map(files.map(f => [f.ownerId, f.ownerName]))
  const ownerIds = shared ? [user.id, ...others] : [user.id]
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    if (shared && !others.length) { setError('اختر مشرفًا مشاركًا على الأقل.'); return }
    setSaving(true)
    setError('')
    try {
      const { id } = await api<{id: string}>('projects', 'POST', {
        name: form.get('name'), kind: shared ? 'shared' : 'independent',
        managerIds: ownerIds, mosqueIds: ownerIds.map(id => form.get('file-' + id)),
      })
      navigate('/projects/' + id, { replace: true })
    } catch (err) { setError(errorMessage(err)); setSaving(false) }
  }
  return <><Link className="back-link" to="/">العودة إلى المشاريع</Link>
    <form className="detail-panel project-form" onSubmit={submit}>
      <h1>إنشاء مشروع</h1>
      <label>اسم المشروع<input name="name" required maxLength={200} /></label>
      <label>نوع المشروع<select value={shared ? 'shared' : 'independent'} onChange={e => setShared(e.target.value === 'shared')}>
        <option value="independent">مستقل</option><option value="shared">مشترك</option>
      </select></label>
      {shared && <fieldset><legend>المشرفون المشاركون</legend>
        {Array.from(owners).filter(([id]) => id !== user.id).map(([id, name]) =>
          <label className="check-row" key={id}><input type="checkbox" checked={others.includes(id)}
            onChange={e => setOthers(e.target.checked ? [...others, id] : others.filter(x => x !== id))} />{name}</label>)}
      </fieldset>}
      {ownerIds.map(owner => <label key={owner}>ملف المسجد · {owners.get(owner) ?? user.name}
        <select name={'file-' + owner} defaultValue="" required><option value="" disabled>اختر ملف المسجد</option>
          {files.filter(f => f.ownerId === owner).map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select></label>)}
      {!owners.has(user.id) && <p>تحتاج إلى ملف مسجد في مساحة عملك قبل إنشاء مشروع.</p>}
      {error && <p role="alert">{error}</p>}
      <button className="button-link" disabled={saving || !owners.has(user.id)}>حفظ المشروع</button>
    </form></>
}
