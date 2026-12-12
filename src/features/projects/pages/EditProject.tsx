import { useState, type FormEvent } from 'react'
import type { ProjectRecord } from '../../../../shared/projects'
import { api, errorMessage } from '../../../shared/lib/api'
import { statusLabels } from '../domain/status'

export function EditProject({ project, saved }: { project: ProjectRecord; saved: () => void }) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setSaving(true)
    try {
      await api('projects/' + project.id, 'PATCH', { name: data.get('name'), status: data.get('status') })
      saved()
    } catch (err) { setError(errorMessage(err)); setSaving(false) }
  }
  if (!open) return <button className="button-link edit-action" onClick={() => setOpen(true)}>تعديل بيانات المشروع</button>
  return <form className="detail-panel project-form edit-action" onSubmit={submit}>
    <h2>تعديل بيانات المشروع</h2>
    <label>اسم المشروع<input name="name" defaultValue={project.name} required maxLength={200} /></label>
    <label>حالة المشروع<select name="status" defaultValue={project.status}>
      {Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select></label>
    {error && <p role="alert">{error}</p>}
    <div className="form-actions">
      <button className="button-link" disabled={saving}>حفظ التعديلات</button>
      <button className="button-secondary" type="button" disabled={saving} onClick={() => setOpen(false)}>إلغاء</button>
    </div>
  </form>
}
