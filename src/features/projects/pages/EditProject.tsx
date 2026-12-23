import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import type { ProjectRecord } from '../../../../shared/projects'
import { ConfirmDeleteModal } from '../../../shared/components/ConfirmDeleteModal'
import { api, errorMessage } from '../../../shared/lib/api'
import { softDeleteEntity } from '../../../shared/lib/trashClient'
import { statusLabels } from '../domain/status'

export function EditProject({ project, saved }: { project: ProjectRecord; saved: () => void }) {
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setSaving(true)
    try {
      await api('projects/' + project.id, 'PATCH', { name: data.get('name'), status: data.get('status') })
      saved()
    } catch (err) { setError(errorMessage(err)); setSaving(false) }
  }

  async function handleConfirmDelete() {
    setDeleting(true)
    setDeleteError('')
    try {
      await softDeleteEntity('project', project.id)
      setDeleteOpen(false)
      saved()
      void navigate('/', { replace: true })
    } catch (err) {
      setDeleteError(errorMessage(err))
      setDeleting(false)
    }
  }

  const deleteModal = (
    <ConfirmDeleteModal
      open={deleteOpen}
      itemName={project.name}
      itemContext={project.mosqueName ? `المسجد: ${project.mosqueName}` : undefined}
      requireCheckbox
      busy={deleting}
      error={deleteError}
      onConfirm={handleConfirmDelete}
      onCancel={() => {
        setDeleteOpen(false)
        setDeleteError('')
      }}
    />
  )

  if (!open) {
    return (
      <>
        <div className="form-actions edit-action">
          {project.canManage && (
            <button type="button" className="button-link" onClick={() => setOpen(true)}>
              تعديل بيانات المشروع
            </button>
          )}
          <button
            type="button"
            className="soft-delete-btn"
            onClick={() => {
              setDeleteError('')
              setDeleteOpen(true)
            }}
          >
            🗑️ حذف المشروع
          </button>
        </div>
        {deleteModal}
      </>
    )
  }

  return (
    <>
      <form className="detail-panel project-form edit-action" onSubmit={submit}>
        <h2>تعديل بيانات المشروع</h2>
        <label>اسم المشروع<input name="name" defaultValue={project.name} required maxLength={200} /></label>
        <label>حالة المشروع<select name="status" defaultValue={project.status}>
          {Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
        {error && <p role="alert">{error}</p>}
        <div className="form-actions">
          <button className="button-link" disabled={saving}>حفظ التعديلات</button>
          <button className="button-secondary" type="button" disabled={saving} onClick={() => setOpen(false)}>إلغاء</button>
          <button
            type="button"
            className="soft-delete-btn"
            disabled={saving}
            onClick={() => {
              setDeleteError('')
              setDeleteOpen(true)
            }}
          >
            🗑️ حذف المشروع
          </button>
        </div>
      </form>
      {deleteModal}
    </>
  )
}
