import { useEffect, useId, useRef, useState } from 'react'
import type { AttachmentRecord } from '../../../../shared/field'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage, uploadAttachmentFile } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { createRequestId } from '../domain/observationStatus'

interface UploadQueueItem {
  id: string
  clientRequestId: string
  file: File
  status: 'uploading' | 'failed'
  progress: number
  error: string
  replaceAttachmentId?: string
}

export function PhotoAttachments({
  projectId,
  visitId,
  observationId,
  formSubmissionId,
  formFieldKey,
  formContextKey,
  attachments,
  canEdit,
  label,
  onChanged,
}: {
  projectId: string
  visitId?: string
  observationId?: string
  formSubmissionId?: string
  formFieldKey?: string
  formContextKey?: string
  attachments: readonly AttachmentRecord[]
  canEdit: boolean
  label: string
  onChanged: () => void
}) {
  const inputBaseId = useId()
  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)
  const replaceRef = useRef<HTMLInputElement>(null)
  const [queue, setQueue] = useState<UploadQueueItem[]>([])
  const [preview, setPreview] = useState<AttachmentRecord | null>(null)
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null)
  const [modalError, setModalError] = useState('')
  const [busyAction, setBusyAction] = useState(false)

  useEffect(() => {
    if (!preview) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPreview(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [preview])

  async function runUpload(item: UploadQueueItem) {
    setQueue((prev) =>
      prev.some((q) => q.id === item.id)
        ? prev.map((q) => (q.id === item.id ? { ...q, status: 'uploading', progress: 0, error: '' } : q))
        : [...prev, item],
    )
    try {
      await uploadAttachmentFile<AttachmentRecord>({
        projectId,
        visitId,
        observationId,
        formSubmissionId,
        formFieldKey,
        formContextKey,
        replaceAttachmentId: item.replaceAttachmentId,
        clientRequestId: item.clientRequestId,
        file: item.file,
        onProgress: (percent) => {
          setQueue((prev) => prev.map((q) => (q.id === item.id ? { ...q, progress: percent } : q)))
        },
      })
      setQueue((prev) => prev.filter((q) => q.id !== item.id))
      if (item.replaceAttachmentId) setPreview(null)
      onChanged()
    } catch (err) {
      setQueue((prev) =>
        prev.map((q) =>
          q.id === item.id ? { ...q, status: 'failed', error: errorMessage(err) } : q,
        ),
      )
    }
  }

  function handleSelectedFiles(fileList: FileList | null, replaceAttachmentId?: string) {
    if (!fileList || fileList.length === 0) return
    const files = Array.from(fileList)
    for (const file of files) {
      const id = createRequestId()
      void runUpload({
        id,
        clientRequestId: id,
        file,
        status: 'uploading',
        progress: 0,
        error: '',
        replaceAttachmentId,
      })
    }
  }

  async function archivePhoto(attachment: AttachmentRecord) {
    setBusyAction(true)
    setModalError('')
    try {
      await api(`projects/${encodeURIComponent(projectId)}/attachments/${encodeURIComponent(attachment.id)}/archive`, 'POST', {})
      setPreview(null)
      onChanged()
    } catch (err) {
      setModalError(errorMessage(err))
    } finally {
      setBusyAction(false)
    }
  }

  return (
    <div className="photo-section" aria-label={label}>
      {canEdit && (
        <div className="photo-actions">
          <input
            ref={cameraRef}
            id={`${inputBaseId}-camera`}
            className="visually-hidden"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            onChange={(e) => {
              handleSelectedFiles(e.target.files)
              e.target.value = ''
            }}
          />
          <input
            ref={galleryRef}
            id={`${inputBaseId}-gallery`}
            className="visually-hidden"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            onChange={(e) => {
              handleSelectedFiles(e.target.files)
              e.target.value = ''
            }}
          />
          <input
            ref={replaceRef}
            id={`${inputBaseId}-replace`}
            className="visually-hidden"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              if (replaceTargetId) handleSelectedFiles(e.target.files, replaceTargetId)
              setReplaceTargetId(null)
              e.target.value = ''
            }}
          />
          <button
            type="button"
            className="button-secondary photo-btn"
            onClick={() => cameraRef.current?.click()}
            aria-label={`التقاط صورة بالكاميرا — ${label}`}
          >
            <Icon name="camera" />
            <span>التقاط صورة</span>
          </button>
          <button
            type="button"
            className="button-secondary photo-btn"
            onClick={() => galleryRef.current?.click()}
            aria-label={`إرفاق صور من الجهاز — ${label}`}
          >
            <Icon name="photo" />
            <span>إرفاق صور</span>
          </button>
        </div>
      )}

      {queue.length > 0 && (
        <ul className="upload-queue" aria-live="polite">
          {queue.map((item) => (
            <li key={item.id} className={`upload-item upload-item--${item.status}`}>
              <div className="upload-item-info">
                <strong>{item.file.name || 'صورة'}</strong>
                {item.status === 'uploading' ? (
                  <span role="status">جارٍ الرفع… {item.progress}%</span>
                ) : (
                  <span role="alert">{item.error}</span>
                )}
              </div>
              {item.status === 'uploading' && (
                <div className="upload-progress" role="progressbar" aria-valuenow={item.progress} aria-valuemin={0} aria-valuemax={100}>
                  <span style={{ width: `${item.progress}%` }} />
                </div>
              )}
              {item.status === 'failed' && (
                <div className="upload-item-actions">
                  <button type="button" className="button-link" onClick={() => void runUpload(item)}>
                    إعادة المحاولة
                  </button>
                  <button
                    type="button"
                    className="button-secondary"
                    onClick={() => setQueue((prev) => prev.filter((q) => q.id !== item.id))}
                  >
                    إزالة من القائمة
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {attachments.length > 0 && (
        <div className="photo-thumbs">
          {attachments.map((attachment, index) => (
            <button
              key={attachment.id}
              type="button"
              className="photo-thumb-btn"
              onClick={() => {
                setModalError('')
                setPreview(attachment)
              }}
              aria-label={`معاينة الصورة ${index + 1} (${attachment.originalFilename ?? label})`}
            >
              <img
                src={`/api/attachments/${encodeURIComponent(attachment.id)}/content`}
                alt={attachment.caption || attachment.originalFilename || `صورة ${index + 1}`}
                loading="lazy"
              />
            </button>
          ))}
        </div>
      )}

      {preview && (
        <div className="photo-lightbox" role="dialog" aria-modal="true" aria-label="معاينة الصورة بالحجم الكامل">
          <div className="photo-lightbox-backdrop" onClick={() => setPreview(null)} />
          <div className="photo-lightbox-card">
            <div className="photo-lightbox-header">
              <strong>{preview.originalFilename || 'صورة مرفقة'}</strong>
              <button
                type="button"
                className="button-secondary lightbox-close"
                onClick={() => setPreview(null)}
                aria-label="إغلاق المعاينة"
              >
                <Icon name="close" />
                <span>إغلاق</span>
              </button>
            </div>
            <div className="photo-lightbox-body">
              <img
                src={`/api/attachments/${encodeURIComponent(preview.id)}/content`}
                alt={preview.caption || preview.originalFilename || 'صورة مرفقة'}
              />
            </div>
            <div className="photo-lightbox-meta">
              <span>أضافها: <strong>{preview.createdByName}</strong></span>
              <span>التاريخ: {formatSaudiDateTime(preview.createdAt)}</span>
              {preview.caption && <span>الوصف: {preview.caption}</span>}
            </div>
            {modalError && <p role="alert">{modalError}</p>}
            {preview.canEdit && (
              <div className="form-actions">
                <button
                  type="button"
                  className="button-secondary"
                  disabled={busyAction}
                  onClick={() => {
                    setReplaceTargetId(preview.id)
                    replaceRef.current?.click()
                  }}
                >
                  استبدال الصورة
                </button>
                <button
                  type="button"
                  className="button-danger"
                  disabled={busyAction}
                  onClick={() => void archivePhoto(preview)}
                >
                  {busyAction ? 'جارٍ الإزالة…' : 'إزالة الصورة (أرشفة)'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
