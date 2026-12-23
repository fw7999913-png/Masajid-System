// Project Documents & Contracts Vault ("ملفات وعقود المشروع").
// Supports PDF, Word, Excel, and Images (up to 20 MB), 6 category tags,
// pinning key files (e.g. approved contract/plans) to top, instant filter/search,
// one-tap mobile open/download with UTF-8 filenames, and soft-archive only.
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link } from 'react-router'
import type { Project } from '../../projects/domain/project'
import {
  ACCEPT_REFERENCE_FILES,
  DOCUMENT_CATEGORIES,
  getDocumentCategoryLabel,
  isImageMediaType,
  MAX_REFERENCE_FILE_BYTES,
  type AllowedDocumentMediaType,
  type DocumentCategory,
  type ProjectDocumentRecord,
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
  demoArchiveDocument,
  demoCreateDocument,
  demoListDocuments,
  demoUpdateDocument,
} from '../data/demoWorkspaceStore'

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} ب`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ك.ب`
  return `${(bytes / (1024 * 1024)).toFixed(1)} م.ب`
}

function mediaBadge(mediaType: string): string {
  if (mediaType === 'application/pdf') return 'PDF'
  if (mediaType.includes('word')) return 'Word'
  if (mediaType.includes('excel') || mediaType.includes('spreadsheet')) return 'Excel'
  if (mediaType.startsWith('image/')) return 'صورة'
  return 'ملف'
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

export function DocumentsVaultPage({
  project,
  connected,
}: {
  project: Project
  connected: boolean
}) {
  const canEdit = !connected || project.assigned !== false
  const [documents, setDocuments] = useState<ProjectDocumentRecord[]>(() =>
    connected ? [] : demoListDocuments(project.id),
  )
  const [loading, setLoading] = useState(connected)
  const [reloadTick, setReloadTick] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [categoryFilter, setCategoryFilter] = useState<DocumentCategory | 'all'>('all')
  const [search, setSearch] = useState('')

  // Upload composer
  const [uploaderOpen, setUploaderOpen] = useState(false)
  const [docTitle, setDocTitle] = useState('')
  const [docCategory, setDocCategory] = useState<DocumentCategory>('contract')
  const [docNotes, setDocNotes] = useState('')
  const [docPinned, setDocPinned] = useState(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)

  // Inline edit
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editCategory, setEditCategory] = useState<DocumentCategory>('other')
  const [editNotes, setEditNotes] = useState('')

  const [lightbox, setLightbox] = useState<{ url: string; label: string } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ProjectDocumentRecord | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  const cameraRef = useRef<HTMLInputElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const mosqueTitle = project.mosqueName.trim() || project.name

  useEffect(() => {
    document.title = `ملفات وعقود المشروع — ${mosqueTitle} | نظام مساجد`
  }, [mosqueTitle])

  function loadDocuments() {
    if (!connected) {
      setDocuments(demoListDocuments(project.id))
      return
    }
    setReloadTick((t) => t + 1)
  }

  useEffect(() => {
    if (!connected) return
    const controller = new AbortController()
    api<ProjectDocumentRecord[]>(
      `projects/${encodeURIComponent(project.id)}/documents`,
      'GET',
      undefined,
      controller.signal,
    )
      .then((list) => {
        if (controller.signal.aborted) return
        setDocuments(list)
        setError('')
        setLoading(false)
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setError(errorMessage(err))
        setLoading(false)
      })
    return () => controller.abort()
  }, [project.id, connected, reloadTick])

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase()
    return documents.filter((d) => {
      if (categoryFilter !== 'all' && d.category !== categoryFilter) return false
      if (!q) return true
      const hay = [d.title, d.notes, d.originalFilename ?? '', getDocumentCategoryLabel(d.category)]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [documents, categoryFilter, search])

  const [burstCameraOpen, setBurstCameraOpen] = useState(false)

  async function handleFilePick(e: ChangeEvent<HTMLInputElement>, compressIfImage: boolean) {
    setError('')
    const raw = e.target.files?.[0]
    e.target.value = ''
    if (!raw) return

    let processed = raw
    if (compressIfImage && raw.type.startsWith('image/')) {
      processed = await compressFormImage(raw)
    }

    if (processed.size > MAX_REFERENCE_FILE_BYTES) {
      setError('حجم الملف يتجاوز الحد المسموح (20 ميجابايت). اختر ملفًا أصغر.')
      return
    }
    setSelectedFile(processed)
    if (!docTitle.trim()) {
      setDocTitle(raw.name.replace(/\.[^.]+$/, ''))
    }
  }

  async function handleBurstDocumentPhotos(files: File[]) {
    if (files.length === 0) return
    setError('')
    const latest = files[files.length - 1]!
    const processed = await compressFormImage(latest)
    if (processed.size > MAX_REFERENCE_FILE_BYTES) {
      setError('حجم الصورة يتجاوز الحد المسموح (20 ميجابايت).')
      return
    }
    setSelectedFile(processed)
    if (!docTitle.trim()) {
      setDocTitle('مستند مصوّر')
    }
  }

  async function handleUpload(e: FormEvent) {
    e.preventDefault()
    if (!selectedFile) {
      setError('اختر ملفًا أو التقط صورة للمستند قبل الحفظ.')
      return
    }
    const cleanTitle = docTitle.trim() || selectedFile.name.replace(/\.[^.]+$/, '') || 'ملف مرجعي'
    setUploading(true)
    setError('')
    setNotice('')
    try {
      if (!connected) {
        const mediaType = inferAllowedMediaType(selectedFile)
        const previewUrl = URL.createObjectURL(selectedFile)
        demoCreateDocument(project.id, {
          title: cleanTitle,
          category: docCategory,
          notes: docNotes,
          pinned: docPinned,
          mediaType,
          byteSize: selectedFile.size,
          originalFilename: selectedFile.name,
          previewUrl,
        })
      } else {
        const params = new URLSearchParams({ category: docCategory })
        if (docPinned) params.set('pinned', '1')
        await uploadBinaryEndpoint<ProjectDocumentRecord>(
          `projects/${encodeURIComponent(project.id)}/documents?${params.toString()}`,
          selectedFile,
          {
            'Content-Type': selectedFile.type || inferAllowedMediaType(selectedFile),
            'X-Filename': encodeURIComponent(selectedFile.name),
            'X-Doc-Title': encodeURIComponent(cleanTitle),
            'X-Doc-Notes': encodeURIComponent(docNotes.trim()),
          },
        )
      }
      setDocTitle('')
      setDocCategory('contract')
      setDocNotes('')
      setDocPinned(false)
      setSelectedFile(null)
      setUploaderOpen(false)
      setNotice('تم رفع الملف وحفظه في ملفات المشروع.')
      await loadDocuments()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setUploading(false)
    }
  }

  async function handleTogglePin(doc: ProjectDocumentRecord) {
    setError('')
    try {
      if (!connected) {
        demoUpdateDocument(doc.id, { pinned: !doc.pinned })
      } else {
        await api(`projects/${encodeURIComponent(project.id)}/documents/${encodeURIComponent(doc.id)}`, 'PATCH', {
          pinned: !doc.pinned,
        })
      }
      await loadDocuments()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  function startEdit(doc: ProjectDocumentRecord) {
    setEditingId(doc.id)
    setEditTitle(doc.title)
    setEditCategory(doc.category)
    setEditNotes(doc.notes)
  }

  async function handleSaveEdit(docId: string) {
    if (!editTitle.trim()) {
      setError('أدخل عنوانًا للملف.')
      return
    }
    setError('')
    try {
      if (!connected) {
        demoUpdateDocument(docId, { title: editTitle, category: editCategory, notes: editNotes })
      } else {
        await api(`projects/${encodeURIComponent(project.id)}/documents/${encodeURIComponent(docId)}`, 'PATCH', {
          title: editTitle,
          category: editCategory,
          notes: editNotes,
        })
      }
      setEditingId(null)
      setNotice('تم تحديث بيانات الملف.')
      await loadDocuments()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    setDeleteError('')
    setError('')
    try {
      if (!connected) {
        demoArchiveDocument(deleteTarget.id)
        demoPushTrashItem({
          entityType: 'document',
          entityId: deleteTarget.id,
          title: deleteTarget.title,
          subtitle: deleteTarget.originalFilename ?? getDocumentCategoryLabel(deleteTarget.category),
          projectId: project.id,
          projectName: mosqueTitle,
          snapshot: deleteTarget,
        })
      } else {
        await softDeleteEntity('document', deleteTarget.id)
      }
      setDeleteTarget(null)
      setNotice('تم نقل الملف إلى سلة المحذوفات.')
      loadDocuments()
    } catch (err) {
      setDeleteError(errorMessage(err))
    } finally {
      setDeleting(false)
    }
  }

  function contentUrl(doc: ProjectDocumentRecord, download = false): string {
    if (!connected) return doc.previewUrl ?? ''
    return `/api/projects/${encodeURIComponent(project.id)}/documents/${encodeURIComponent(doc.id)}/content${download ? '?download=1' : ''}`
  }

  return (
    <div className="ws-page">
      <header className="ws-header-card">
        <div className="ws-header-main">
          <div>
            <nav className="ws-crumb" aria-label="مسار التنقل">
              <Link to="/">المشاريع</Link>
              <span aria-hidden="true">/</span>
              <Link to={`/projects/${encodeURIComponent(project.id)}`}>{mosqueTitle}</Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">ملفات وعقود المشروع</span>
            </nav>
            <h1>📁 ملفات وعقود المشروع</h1>
            <p className="ws-subtitle">العقود، المخططات، الرخص، وجداول الكميات للرجوع السريع في الموقع (حتى 20 م.ب)</p>
          </div>

          {canEdit && (
            <button
              type="button"
              className="ws-primary-btn"
              onClick={() => {
                setUploaderOpen((o) => !o)
                setError('')
              }}
            >
              <Icon name={uploaderOpen ? 'close' : 'plus'} />
              <span>{uploaderOpen ? 'إغلاق' : 'رفع ملف'}</span>
            </button>
          )}
        </div>

        <div className="ws-toolbar">
          <label className="ws-search-box">
            <Icon name="search" />
            <input
              type="search"
              placeholder="ابحث بالاسم أو الوسم…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <span className="ws-count-pill">{formatNumber(filteredDocs.length)} ملف</span>
        </div>

        <div className="ws-tag-bar" role="group" aria-label="تصفية حسب نوع الملف">
          <button
            type="button"
            className={`ws-tag-pill${categoryFilter === 'all' ? ' is-active' : ''}`}
            onClick={() => setCategoryFilter('all')}
          >
            الكل ({formatNumber(documents.length)})
          </button>
          {DOCUMENT_CATEGORIES.map((cat) => {
            const cnt = documents.filter((d) => d.category === cat.code).length
            return (
              <button
                key={cat.code}
                type="button"
                className={`ws-tag-pill${categoryFilter === cat.code ? ' is-active' : ''}`}
                onClick={() => setCategoryFilter(cat.code)}
              >
                {cat.label} {cnt > 0 ? `(${formatNumber(cnt)})` : ''}
              </button>
            )
          })}
        </div>
      </header>

      {error && (
        <div className="ws-alert ws-alert--error" role="alert">
          <span>{error}</span>
          <button type="button" className="ws-alert-close" onClick={() => setError('')} aria-label="إغلاق">×</button>
        </div>
      )}
      {notice && (
        <div className="ws-alert ws-alert--ok" role="status">
          <span>{notice}</span>
          <button type="button" className="ws-alert-close" onClick={() => setNotice('')} aria-label="إغلاق">×</button>
        </div>
      )}

      {uploaderOpen && canEdit && (
        <form className="ws-composer-card" onSubmit={handleUpload}>
          <div className="ws-media-actions">
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPT_REFERENCE_FILES}
              className="hidden"
              style={{ display: 'none' }}
              aria-hidden="true"
              tabIndex={-1}
              onChange={(e) => void handleFilePick(e, false)}
            />
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              style={{ display: 'none' }}
              aria-hidden="true"
              tabIndex={-1}
              onChange={(e) => void handleFilePick(e, true)}
            />
            <button type="button" className="ws-media-btn" onClick={() => fileInputRef.current?.click()}>
              📎 اختيار ملف (PDF / Word / Excel / صورة)
            </button>
            <button type="button" className="ws-media-btn" onClick={() => setBurstCameraOpen(true)}>
              📷 تصوير مستند
            </button>
          </div>

          {selectedFile && (
            <div className="ws-selected-file">
              <span>الملف المحدد: <strong>{selectedFile.name}</strong> ({formatFileSize(selectedFile.size)})</span>
              <button type="button" className="ws-chip-remove" onClick={() => setSelectedFile(null)} aria-label="إزالة الملف">
                ×
              </button>
            </div>
          )}

          <div className="ws-field-grid">
            <div className="ws-field">
              <label htmlFor="doc-title">اسم الملف المرجعي</label>
              <input
                id="doc-title"
                type="text"
                maxLength={200}
                required
                placeholder="مثال: عقد المقاول المعتمد أو مخطط السباكة"
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
              />
            </div>

            <div className="ws-field">
              <label htmlFor="doc-cat">التصنيف بالوسم</label>
              <select
                id="doc-cat"
                value={docCategory}
                onChange={(e) => setDocCategory(e.target.value as DocumentCategory)}
              >
                {DOCUMENT_CATEGORIES.map((c) => (
                  <option key={c.code} value={c.code}>{c.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="ws-field">
            <label htmlFor="doc-notes">ملاحظة مختصرة (اختياري)</label>
            <input
              id="doc-notes"
              type="text"
              maxLength={2000}
              placeholder="رقم النسخة أو تفاصيل سريعة…"
              value={docNotes}
              onChange={(e) => setDocNotes(e.target.value)}
            />
          </div>

          <label className="ws-pin-toggle">
            <input
              type="checkbox"
              checked={docPinned}
              onChange={(e) => setDocPinned(e.target.checked)}
            />
            <span>📌 تثبيت هذا الملف بالأعلى للرجوع السريع</span>
          </label>

          <div className="ws-form-actions">
            <button type="submit" className="ws-primary-btn" disabled={uploading || !selectedFile}>
              {uploading ? 'جارٍ الرفع…' : 'رفع وحفظ الملف'}
            </button>
            <button type="button" className="ws-ghost-btn" onClick={() => setUploaderOpen(false)}>
              إلغاء
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="ws-empty" role="status">جارٍ تحميل ملفات المشروع…</p>
      ) : filteredDocs.length === 0 ? (
        <div className="ws-empty-card">
          <p className="ws-empty-title">
            {search.trim() || categoryFilter !== 'all'
              ? 'لا توجد ملفات مطابقة للفلترة الحالية.'
              : 'لم تُرفع ملفات أو عقود لهذا المشروع بعد.'}
          </p>
          {canEdit && !uploaderOpen && (
            <button type="button" className="ws-primary-btn" onClick={() => setUploaderOpen(true)}>
              <Icon name="plus" />
              <span>رفع أول ملف مرجعي</span>
            </button>
          )}
        </div>
      ) : (
        <div className="ws-cards-list">
          {filteredDocs.map((doc) => {
            const isEditing = editingId === doc.id
            const isImg = isImageMediaType(doc.mediaType)
            const openHref = contentUrl(doc, false)
            const downloadHref = contentUrl(doc, true)

            return (
              <article key={doc.id} className={`ws-doc-card${doc.pinned ? ' is-pinned' : ''}`}>
                <div className="ws-doc-head">
                  <div className="ws-doc-badges">
                    {doc.pinned && <span className="ws-pin-badge">📌 مثبّت</span>}
                    <span className="ws-cat-badge">{getDocumentCategoryLabel(doc.category)}</span>
                    <span className="ws-type-badge">{mediaBadge(doc.mediaType)}</span>
                  </div>

                  {!isEditing && (
                    <div className="ws-note-icon-actions">
                      {doc.canEdit && (
                        <>
                          <button
                            type="button"
                            className={`ws-icon-btn${doc.pinned ? ' is-active' : ''}`}
                            onClick={() => void handleTogglePin(doc)}
                            aria-label={doc.pinned ? 'إلغاء التثبيت' : 'تثبيت بالأعلى'}
                            title={doc.pinned ? 'إلغاء التثبيت' : 'تثبيت بالأعلى'}
                          >
                            📌
                          </button>
                          <button
                            type="button"
                            className="ws-icon-btn"
                            onClick={() => startEdit(doc)}
                            aria-label="تعديل بيانات الملف"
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
                          setDeleteTarget(doc)
                        }}
                        aria-label={`حذف الملف ${doc.title}`}
                        title="حذف الملف"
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
                      placeholder="اسم الملف"
                    />
                    <select
                      value={editCategory}
                      onChange={(e) => setEditCategory(e.target.value as DocumentCategory)}
                    >
                      {DOCUMENT_CATEGORIES.map((c) => (
                        <option key={c.code} value={c.code}>{c.label}</option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      placeholder="ملاحظة مختصرة"
                    />
                    <div className="ws-form-actions">
                      <button type="button" className="ws-primary-btn" onClick={() => void handleSaveEdit(doc.id)}>
                        حفظ
                      </button>
                      <button type="button" className="ws-ghost-btn" onClick={() => setEditingId(null)}>
                        إلغاء
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <h2 className="ws-doc-title">{doc.title}</h2>
                    {doc.notes && <p className="ws-doc-notes">{doc.notes}</p>}
                  </>
                )}

                <footer className="ws-doc-footer">
                  <span className="ws-meta-line">
                    {doc.originalFilename ?? 'ملف'} · {formatFileSize(doc.byteSize)} · {formatSaudiDateTime(doc.updatedAt)}
                  </span>

                  <div className="ws-doc-actions">
                    {connected ? (
                      <>
                        {isImg ? (
                          <button
                            type="button"
                            className="ws-action-btn"
                            onClick={() => setLightbox({ url: openHref, label: doc.title })}
                          >
                            معاينة
                          </button>
                        ) : (
                          <a className="ws-action-btn" href={openHref} target="_blank" rel="noreferrer">
                            فتح
                          </a>
                        )}
                        <a className="ws-action-btn ws-action-btn--primary" href={downloadHref} download>
                          <Icon name="download" />
                          <span>تنزيل</span>
                        </a>
                      </>
                    ) : doc.previewUrl ? (
                      <a
                        className="ws-action-btn ws-action-btn--primary"
                        href={doc.previewUrl}
                        download={doc.originalFilename ?? doc.title}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <Icon name="download" />
                        <span>فتح / تنزيل</span>
                      </a>
                    ) : (
                      <span className="ws-demo-tag">ملف تجريبي للمعاينة</span>
                    )}
                  </div>
                </footer>
              </article>
            )
          })}
        </div>
      )}

      <BurstCameraModal
        open={burstCameraOpen}
        sectionBadge="تصوير مستند للخزنة"
        onConfirm={(files) => handleBurstDocumentPhotos(files)}
        onClose={() => setBurstCameraOpen(false)}
        onFallbackCapture={() => cameraRef.current?.click()}
      />

      {lightbox && (
        <div className="ws-lightbox" role="dialog" aria-modal="true" aria-label={lightbox.label} onClick={() => setLightbox(null)}>
          <div className="ws-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <div className="ws-lightbox-head">
              <span>{lightbox.label}</span>
              <button type="button" className="ws-modal-close" onClick={() => setLightbox(null)} aria-label="إغلاق">×</button>
            </div>
            <img src={lightbox.url} alt={lightbox.label} />
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        itemName={deleteTarget?.title ?? ''}
        itemContext={
          deleteTarget
            ? `${getDocumentCategoryLabel(deleteTarget.category)}${deleteTarget.originalFilename ? ` · ${deleteTarget.originalFilename}` : ''}`
            : ''
        }
        requireCheckbox={true}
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
