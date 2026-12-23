// Lightweight Mobile-First Notes ("الكشكول") for both Project-scoped and Association-wide general notebook.
// Supports pinning, instant search, editing, soft-archive, image zoom preview,
// and media attachments via Camera (capture="environment" WITHOUT multiple + JPEG <=1280px compression),
// Gallery (multiple), and Reference File (PDF/Word/Excel up to 20 MB).
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link } from 'react-router'
import type { Project } from '../../projects/domain/project'
import {
  ACCEPT_REFERENCE_FILES,
  isImageMediaType,
  MAX_REFERENCE_FILE_BYTES,
  type AllowedDocumentMediaType,
  type NotebookAttachmentRecord,
  type NotebookNoteRecord,
} from '../../../../shared/workspace'
import { compressFormImage } from '../../forms/lib/compressImage'
import { BurstCameraModal } from '../../../shared/components/BurstCameraModal'
import { ConfirmDeleteModal } from '../../../shared/components/ConfirmDeleteModal'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage, uploadBinaryEndpoint } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { demoPushTrashItem, softDeleteEntity } from '../../../shared/lib/trashClient'
import {
  demoAddNoteAttachment,
  demoArchiveNote,
  demoArchiveNoteAttachment,
  demoCreateNote,
  demoListNotes,
  demoUpdateNote,
} from '../data/demoWorkspaceStore'

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ب`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ك.ب`
  return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`
}

function inferAllowedMediaType(file: File): AllowedDocumentMediaType {
  const mime = file.type.toLowerCase()
  if (
    mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp'
    || mime === 'application/pdf' || mime === 'application/msword'
    || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    || mime === 'application/vnd.ms-excel'
    || mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    return mime
  }
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (ext === 'pdf') return 'application/pdf'
  if (ext === 'doc') return 'application/msword'
  if (ext === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  if (ext === 'xls') return 'application/vnd.ms-excel'
  if (ext === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  if (ext === 'png') return 'image/png'
  if (ext === 'webp') return 'image/webp'
  return 'image/jpeg'
}

export function NotebookPage({
  project,
  connected,
}: {
  project: Project | null
  connected: boolean
}) {
  const projectId = project?.id ?? null
  const canCreate = !connected || !project || project.assigned !== false
  const [notes, setNotes] = useState<NotebookNoteRecord[]>(() =>
    connected ? [] : demoListNotes(projectId),
  )
  const [loading, setLoading] = useState(connected)
  const [reloadTick, setReloadTick] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')

  // Composer state
  const [composerOpen, setComposerOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [pinned, setPinned] = useState(false)
  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [saving, setSaving] = useState(false)

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editBody, setEditBody] = useState('')

  // Uploading media directly into an existing note
  const [uploadingNoteId, setUploadingNoteId] = useState<string | null>(null)
  const [lightbox, setLightbox] = useState<{ url: string; label: string } | null>(null)

  const composerCameraRef = useRef<HTMLInputElement>(null)
  const composerGalleryRef = useRef<HTMLInputElement>(null)
  const composerFileRef = useRef<HTMLInputElement>(null)

  const mosqueTitle = project ? (project.mosqueName.trim() || project.name) : 'بوابة الجمعية'
  const pageTitle = project ? 'الكشكول' : 'الكشكول العام للجمعية'

  useEffect(() => {
    document.title = `${pageTitle} — ${mosqueTitle} | نظام مساجد`
  }, [pageTitle, mosqueTitle])

  function loadNotes() {
    if (!connected) {
      setNotes(demoListNotes(projectId))
      return
    }
    setReloadTick((t) => t + 1)
  }

  useEffect(() => {
    if (!connected) return
    const controller = new AbortController()
    const path = projectId ? `projects/${encodeURIComponent(projectId)}/notebook` : 'notebook'
    api<NotebookNoteRecord[]>(path, 'GET', undefined, controller.signal)
      .then((list) => {
        if (controller.signal.aborted) return
        setNotes(list)
        setError('')
        setLoading(false)
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setError(errorMessage(err))
        setLoading(false)
      })
    return () => controller.abort()
  }, [projectId, connected, reloadTick])

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return notes
    return notes.filter((n) => {
      const hay = [
        n.title,
        n.body,
        n.createdByName,
        ...n.attachments.map((a) => a.originalFilename ?? ''),
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [notes, search])

  const [burstCameraTarget, setBurstCameraTarget] = useState<
    null | { kind: 'composer' } | { kind: 'note'; noteId: string; title: string }
  >(null)
  const noteFallbackCamRef = useRef<HTMLInputElement>(null)
  const fallbackNoteIdRef = useRef<string | null>(null)

  async function preparePickedFiles(
    fileList: FileList | readonly File[] | null,
    compressImages: boolean,
  ): Promise<File[]> {
    if (!fileList || fileList.length === 0) return []
    const out: File[] = []
    for (const raw of Array.from(fileList)) {
      let processed = raw
      if (compressImages && raw.type.startsWith('image/')) {
        processed = await compressFormImage(raw)
      }
      if (processed.size > MAX_REFERENCE_FILE_BYTES) {
        setError(`الملف "${raw.name}" يتجاوز الحد المسموح (20 ميجابايت).`)
        continue
      }
      out.push(processed)
    }
    return out
  }

  async function handleComposerPick(e: ChangeEvent<HTMLInputElement>, compressImages: boolean) {
    setError('')
    const picked = await preparePickedFiles(e.target.files, compressImages)
    e.target.value = ''
    if (picked.length > 0) {
      setPendingFiles((prev) => [...prev, ...picked])
    }
  }

  async function handleBurstConfirm(files: File[]) {
    const target = burstCameraTarget
    if (!target || files.length === 0) return
    setError('')
    const picked = await preparePickedFiles(files, true)
    if (picked.length === 0) return
    if (target.kind === 'composer') {
      setPendingFiles((prev) => [...prev, ...picked])
      return
    }
    setUploadingNoteId(target.noteId)
    try {
      for (const file of picked) {
        await uploadSingleAttachment(target.noteId, file)
      }
      setNotice('تم إرفاق الصور الملتقطة بالملاحظة.')
      await loadNotes()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setUploadingNoteId(null)
    }
  }

  async function uploadSingleAttachment(noteId: string, file: File): Promise<void> {
    if (!connected) {
      const mediaType = inferAllowedMediaType(file)
      const previewUrl = isImageMediaType(mediaType) ? URL.createObjectURL(file) : undefined
      demoAddNoteAttachment(noteId, {
        mediaType,
        byteSize: file.size,
        originalFilename: file.name,
        previewUrl,
      })
      return
    }
    await uploadBinaryEndpoint<NotebookAttachmentRecord>(
      `notebook/${encodeURIComponent(noteId)}/attachments`,
      file,
      {
        'Content-Type': file.type || inferAllowedMediaType(file),
        'X-Filename': encodeURIComponent(file.name),
      },
    )
  }

  async function handleCreateNote(e: FormEvent) {
    e.preventDefault()
    if (!title.trim() && !body.trim()) {
      setError('أدخل عنوانًا أو نصًا للملاحظة قبل الحفظ.')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      let created: NotebookNoteRecord
      if (!connected) {
        created = demoCreateNote(projectId, { title, body, pinned })
      } else {
        const path = projectId ? `projects/${encodeURIComponent(projectId)}/notebook` : 'notebook'
        created = await api<NotebookNoteRecord>(path, 'POST', { title, body, pinned })
      }
      for (const file of pendingFiles) {
        await uploadSingleAttachment(created.id, file)
      }
      setTitle('')
      setBody('')
      setPinned(false)
      setPendingFiles([])
      setComposerOpen(false)
      setNotice('تم حفظ الملاحظة في الكشكول.')
      await loadNotes()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  async function handleTogglePin(note: NotebookNoteRecord) {
    setError('')
    try {
      if (!connected) {
        demoUpdateNote(note.id, { pinned: !note.pinned })
      } else {
        await api(`notebook/${encodeURIComponent(note.id)}`, 'PATCH', { pinned: !note.pinned })
      }
      await loadNotes()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  function startEdit(note: NotebookNoteRecord) {
    setEditingId(note.id)
    setEditTitle(note.title)
    setEditBody(note.body)
    setError('')
  }

  async function handleSaveEdit(noteId: string) {
    if (!editTitle.trim() && !editBody.trim()) {
      setError('لا يمكن ترك العنوان والنص فارغين.')
      return
    }
    setSaving(true)
    setError('')
    try {
      if (!connected) {
        demoUpdateNote(noteId, { title: editTitle, body: editBody })
      } else {
        await api(`notebook/${encodeURIComponent(noteId)}`, 'PATCH', {
          title: editTitle,
          body: editBody,
        })
      }
      setEditingId(null)
      setNotice('تم تحديث الملاحظة.')
      await loadNotes()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  const [deleteTarget, setDeleteTarget] = useState<{
    entityType: 'notebook_note' | 'notebook_attachment'
    id: string
    noteId?: string
    title: string
    context: string
    thumbnailUrl?: string
    snapshot?: unknown
  } | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  async function handleConfirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    setDeleteError('')
    setError('')
    try {
      if (deleteTarget.entityType === 'notebook_note') {
        if (!connected) {
          demoArchiveNote(deleteTarget.id)
          demoPushTrashItem({
            entityType: 'notebook_note',
            entityId: deleteTarget.id,
            title: deleteTarget.title,
            subtitle: deleteTarget.context,
            projectId,
            projectName: mosqueTitle,
            snapshot: deleteTarget.snapshot,
          })
        } else {
          await softDeleteEntity('notebook_note', deleteTarget.id)
        }
        setNotice('تم نقل الملاحظة إلى سلة المحذوفات.')
      } else {
        if (!connected) {
          if (deleteTarget.noteId) {
            demoArchiveNoteAttachment(deleteTarget.noteId, deleteTarget.id)
          }
          demoPushTrashItem({
            entityType: 'notebook_attachment',
            entityId: deleteTarget.id,
            title: deleteTarget.title,
            subtitle: deleteTarget.context,
            projectId,
            projectName: mosqueTitle,
            snapshot: deleteTarget.snapshot,
          })
        } else {
          await softDeleteEntity('notebook_attachment', deleteTarget.id)
        }
        setNotice('تم نقل المرفق إلى سلة المحذوفات.')
      }
      setDeleteTarget(null)
      loadNotes()
    } catch (err) {
      setDeleteError(errorMessage(err))
    } finally {
      setDeleting(false)
    }
  }

  async function handleAttachToExisting(
    noteId: string,
    e: ChangeEvent<HTMLInputElement>,
    compressImages: boolean,
  ) {
    setError('')
    const picked = await preparePickedFiles(e.target.files, compressImages)
    e.target.value = ''
    if (picked.length === 0) return
    setUploadingNoteId(noteId)
    try {
      for (const file of picked) {
        await uploadSingleAttachment(noteId, file)
      }
      setNotice('تم إرفاق الوسائط بالملاحظة.')
      await loadNotes()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setUploadingNoteId(null)
    }
  }

  function attachmentUrl(att: NotebookAttachmentRecord, download = false): string {
    if (!connected) return att.previewUrl ?? ''
    return `/api/notebook/attachments/${encodeURIComponent(att.id)}/content${download ? '?download=1' : ''}`
  }

  return (
    <div className="ws-page">
      <header className="ws-header-card">
        <div className="ws-header-main">
          <div>
            <nav className="ws-crumb" aria-label="مسار التنقل">
              <Link to="/">المشاريع</Link>
              <span aria-hidden="true">/</span>
              {project ? (
                <>
                  <Link to={`/projects/${encodeURIComponent(project.id)}`}>{mosqueTitle}</Link>
                  <span aria-hidden="true">/</span>
                </>
              ) : null}
              <span aria-current="page">{pageTitle}</span>
            </nav>
            <h1>📝 {pageTitle}</h1>
            <p className="ws-subtitle">
              {project
                ? `ملاحظات سريعة وصور وملفات خاصة بمشروع ${mosqueTitle}`
                : 'ملاحظات عامة ومشتركة للمشرفين على مستوى الجمعية'}
            </p>
          </div>
          {canCreate && (
            <button
              type="button"
              className="ws-primary-btn"
              onClick={() => {
                setComposerOpen((o) => !o)
                setError('')
              }}
            >
              <Icon name={composerOpen ? 'close' : 'plus'} />
              <span>{composerOpen ? 'إغلاق' : 'ملاحظة جديدة'}</span>
            </button>
          )}
        </div>

        <div className="ws-toolbar">
          <label className="ws-search-box">
            <Icon name="search" />
            <input
              type="search"
              placeholder="ابحث في الكشكول…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <span className="ws-count-pill">{formatNumber(filteredNotes.length)} ملاحظة</span>
        </div>
      </header>

      {error && (
        <div className="ws-alert ws-alert--error" role="alert">
          <span>{error}</span>
          <button type="button" className="ws-alert-close" onClick={() => setError('')} aria-label="إغلاق التنبيه">
            ×
          </button>
        </div>
      )}
      {notice && (
        <div className="ws-alert ws-alert--ok" role="status">
          <span>{notice}</span>
          <button type="button" className="ws-alert-close" onClick={() => setNotice('')} aria-label="إغلاق الرسالة">
            ×
          </button>
        </div>
      )}

      {composerOpen && canCreate && (
        <form className="ws-composer-card" onSubmit={handleCreateNote}>
          <div className="ws-field">
            <label htmlFor="nb-title">عنوان الملاحظة (اختياري)</label>
            <input
              id="nb-title"
              type="text"
              maxLength={200}
              placeholder="مثال: موعد توريد البلاط أو تنسيق مع الإمام"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="ws-field">
            <label htmlFor="nb-body">نص الملاحظة</label>
            <textarea
              id="nb-body"
              rows={4}
              maxLength={20000}
              placeholder="اكتب ملاحظتك الميدانية السريعة هنا…"
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </div>

          {/* Media picker buttons — Camera strictly WITHOUT multiple */}
          <div className="ws-media-actions">
            <input
              ref={composerCameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              style={{ display: 'none' }}
              aria-hidden="true"
              tabIndex={-1}
              onChange={(e) => void handleComposerPick(e, true)}
            />
            <input
              ref={composerGalleryRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              style={{ display: 'none' }}
              aria-hidden="true"
              tabIndex={-1}
              onChange={(e) => void handleComposerPick(e, true)}
            />
            <input
              ref={composerFileRef}
              type="file"
              accept={ACCEPT_REFERENCE_FILES}
              className="hidden"
              style={{ display: 'none' }}
              aria-hidden="true"
              tabIndex={-1}
              onChange={(e) => void handleComposerPick(e, false)}
            />

            <button type="button" className="ws-media-btn" onClick={() => setBurstCameraTarget({ kind: 'composer' })}>
              📷 تصوير
            </button>
            <button type="button" className="ws-media-btn" onClick={() => composerGalleryRef.current?.click()}>
              🖼️ الاستوديو
            </button>
            <button type="button" className="ws-media-btn" onClick={() => composerFileRef.current?.click()}>
              📎 ملف
            </button>

            <label className="ws-pin-toggle">
              <input
                type="checkbox"
                checked={pinned}
                onChange={(e) => setPinned(e.target.checked)}
              />
              <span>📌 تثبيت بالأعلى</span>
            </label>
          </div>

          {pendingFiles.length > 0 && (
            <ul className="ws-pending-list">
              {pendingFiles.map((f, idx) => (
                <li key={`${f.name}-${idx}`}>
                  <span>{f.name} ({formatFileSize(f.size)})</span>
                  <button
                    type="button"
                    className="ws-chip-remove"
                    onClick={() => setPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label={`إزالة ${f.name}`}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="ws-form-actions">
            <button type="submit" className="ws-primary-btn" disabled={saving}>
              {saving ? 'جارٍ الحفظ…' : 'حفظ الملاحظة'}
            </button>
            <button
              type="button"
              className="ws-ghost-btn"
              onClick={() => {
                setComposerOpen(false)
                setPendingFiles([])
              }}
            >
              إلغاء
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="ws-empty" role="status">جارٍ تحميل الكشكول…</p>
      ) : filteredNotes.length === 0 ? (
        <div className="ws-empty-card">
          <p className="ws-empty-title">
            {search.trim() ? 'لا توجد ملاحظات مطابقة للبحث.' : 'الكشكول فارغ حاليًا.'}
          </p>
          {canCreate && !composerOpen && !search.trim() && (
            <button type="button" className="ws-primary-btn" onClick={() => setComposerOpen(true)}>
              <Icon name="plus" />
              <span>أضف أول ملاحظة</span>
            </button>
          )}
        </div>
      ) : (
        <div className="ws-cards-list">
          {filteredNotes.map((note) => {
            const isEditing = editingId === note.id
            const imageAtts = note.attachments.filter((a) => a.isImage)
            const fileAtts = note.attachments.filter((a) => !a.isImage)
            return (
              <article key={note.id} className={`ws-note-card${note.pinned ? ' is-pinned' : ''}`}>
                <div className="ws-note-top">
                  <div className="ws-note-heading">
                    {note.pinned && <span className="ws-pin-badge">📌 مثبّت</span>}
                    {note.title && <h2>{note.title}</h2>}
                  </div>
                  {!isEditing && (
                    <div className="ws-note-icon-actions">
                      {note.canEdit && (
                        <>
                          <button
                            type="button"
                            className={`ws-icon-btn${note.pinned ? ' is-active' : ''}`}
                            onClick={() => void handleTogglePin(note)}
                            aria-label={note.pinned ? 'إلغاء التثبيت' : 'تثبيت بالأعلى'}
                            title={note.pinned ? 'إلغاء التثبيت' : 'تثبيت بالأعلى'}
                          >
                            📌
                          </button>
                          <button
                            type="button"
                            className="ws-icon-btn"
                            onClick={() => startEdit(note)}
                            aria-label="تعديل الملاحظة"
                            title="تعديل"
                          >
                            <Icon name="pen" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        className="ws-icon-btn ws-icon-btn--danger"
                        onClick={() => {
                          setDeleteError('')
                          const label = note.title || (note.body.length > 70 ? `${note.body.slice(0, 70)}…` : note.body) || 'ملاحظة كشكول'
                          setDeleteTarget({
                            entityType: 'notebook_note',
                            id: note.id,
                            title: label,
                            context: pageTitle,
                            snapshot: note,
                          })
                        }}
                        aria-label={`حذف الملاحظة ${note.title || ''}`}
                        title="حذف الملاحظة"
                      >
                        🗑️
                      </button>
                    </div>
                  )}
                </div>

                {isEditing ? (
                  <div className="ws-inline-edit">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="عنوان الملاحظة (اختياري)"
                    />
                    <textarea
                      rows={4}
                      value={editBody}
                      onChange={(e) => setEditBody(e.target.value)}
                      placeholder="نص الملاحظة"
                    />
                    <div className="ws-form-actions">
                      <button
                        type="button"
                        className="ws-primary-btn"
                        disabled={saving}
                        onClick={() => void handleSaveEdit(note.id)}
                      >
                        حفظ التعديل
                      </button>
                      <button type="button" className="ws-ghost-btn" onClick={() => setEditingId(null)}>
                        إلغاء
                      </button>
                    </div>
                  </div>
                ) : (
                  note.body && <p className="ws-note-body">{note.body}</p>
                )}

                {imageAtts.length > 0 && (
                  <div className="ws-thumb-grid">
                    {imageAtts.map((att) => {
                      const src = attachmentUrl(att)
                      return (
                        <div key={att.id} className="ws-thumb-item">
                          <button
                            type="button"
                            className="ws-thumb-btn"
                            onClick={() =>
                              setLightbox({ url: src, label: att.originalFilename ?? 'معاينة صورة' })
                            }
                            aria-label={`تكبير ${att.originalFilename ?? 'صورة'}`}
                          >
                            {src ? (
                              <img src={src} alt={att.originalFilename ?? 'صورة مرفقة'} loading="lazy" />
                            ) : (
                              <span className="ws-thumb-placeholder">صورة</span>
                            )}
                          </button>
                          <button
                            type="button"
                            className="ws-thumb-remove"
                            onClick={() => {
                              setDeleteError('')
                              setDeleteTarget({
                                entityType: 'notebook_attachment',
                                id: att.id,
                                noteId: note.id,
                                title: att.originalFilename ?? 'صورة مرفقة بالكشكول',
                                context: note.title || pageTitle,
                                thumbnailUrl: src || undefined,
                                snapshot: { noteId: note.id, attachment: att },
                              })
                            }}
                            aria-label={`حذف الصورة ${att.originalFilename ?? ''}`}
                            title="حذف الصورة"
                          >
                            ×
                          </button>
                        </div>
                      )
                    })}
                  </div>
                )}

                {fileAtts.length > 0 && (
                  <ul className="ws-file-chips">
                    {fileAtts.map((att) => {
                      const href = attachmentUrl(att, true)
                      return (
                        <li key={att.id} className="ws-file-chip">
                          {connected ? (
                            <a href={href} target="_blank" rel="noreferrer">
                              📎 {att.originalFilename ?? 'ملف مرفق'} ({formatFileSize(att.byteSize)})
                            </a>
                          ) : (
                            <span>
                              📎 {att.originalFilename ?? 'ملف مرفق'} ({formatFileSize(att.byteSize)})
                            </span>
                          )}
                          <button
                            type="button"
                            className="ws-chip-remove"
                            onClick={() => {
                              setDeleteError('')
                              setDeleteTarget({
                                entityType: 'notebook_attachment',
                                id: att.id,
                                noteId: note.id,
                                title: att.originalFilename ?? 'ملف مرفق بالكشكول',
                                context: note.title || pageTitle,
                                snapshot: { noteId: note.id, attachment: att },
                              })
                            }}
                            aria-label={`حذف الملف ${att.originalFilename ?? ''}`}
                            title="حذف الملف"
                          >
                            ×
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}

                <footer className="ws-note-footer">
                  <span className="ws-meta-line">
                    {note.createdByName} · {formatSaudiDateTime(note.updatedAt)}
                  </span>

                  {note.canEdit && !isEditing && (
                    <div className="ws-note-attach-bar">
                      <button
                        type="button"
                        className="ws-mini-media-btn"
                        disabled={uploadingNoteId === note.id}
                        onClick={() =>
                          setBurstCameraTarget({
                            kind: 'note',
                            noteId: note.id,
                            title: note.title || 'ملاحظة الكشكول',
                          })
                        }
                      >
                        📷 تصوير
                      </button>
                      <label className="ws-mini-media-btn">
                        🖼️ الاستوديو
                        <input
                          type="file"
                          accept="image/*"
                          multiple
                          className="hidden"
                          style={{ display: 'none' }}
                          aria-hidden="true"
                          tabIndex={-1}
                          disabled={uploadingNoteId === note.id}
                          onChange={(e) => void handleAttachToExisting(note.id, e, true)}
                        />
                      </label>
                      <label className="ws-mini-media-btn">
                        📎 ملف
                        <input
                          type="file"
                          accept={ACCEPT_REFERENCE_FILES}
                          className="hidden"
                          style={{ display: 'none' }}
                          aria-hidden="true"
                          tabIndex={-1}
                          disabled={uploadingNoteId === note.id}
                          onChange={(e) => void handleAttachToExisting(note.id, e, false)}
                        />
                      </label>
                    </div>
                  )}
                </footer>
              </article>
            )
          })}
        </div>
      )}

      {/* Hidden fallback camera input for existing note cards (strictly without multiple) */}
      <input
        ref={noteFallbackCamRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        style={{ display: 'none' }}
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          const nid = fallbackNoteIdRef.current
          fallbackNoteIdRef.current = null
          if (nid) void handleAttachToExisting(nid, e, true)
          else e.target.value = ''
        }}
      />

      <BurstCameraModal
        open={burstCameraTarget !== null}
        sectionBadge={
          burstCameraTarget?.kind === 'note'
            ? burstCameraTarget.title
            : project
              ? `كشكول ${project.mosqueName || project.name}`
              : 'الكشكول العام'
        }
        onConfirm={(files) => handleBurstConfirm(files)}
        onClose={() => setBurstCameraTarget(null)}
        onFallbackCapture={() => {
          if (burstCameraTarget?.kind === 'note') {
            fallbackNoteIdRef.current = burstCameraTarget.noteId
            noteFallbackCamRef.current?.click()
          } else {
            composerCameraRef.current?.click()
          }
        }}
      />

      {lightbox && (
        <div className="ws-lightbox" role="dialog" aria-modal="true" aria-label={lightbox.label} onClick={() => setLightbox(null)}>
          <div className="ws-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <div className="ws-lightbox-head">
              <span>{lightbox.label}</span>
              <button
                type="button"
                className="ws-modal-close"
                onClick={() => setLightbox(null)}
                aria-label="إغلاق المعاينة"
              >
                ×
              </button>
            </div>
            <img src={lightbox.url} alt={lightbox.label} />
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        itemName={deleteTarget?.title ?? ''}
        itemContext={deleteTarget?.context}
        thumbnailUrl={deleteTarget?.thumbnailUrl}
        requireCheckbox={false}
        busy={deleting}
        error={deleteError}
        onConfirm={() => handleConfirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null)
        }}
      />
    </div>
  )
}
