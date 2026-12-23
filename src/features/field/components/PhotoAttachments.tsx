import { useEffect, useId, useRef, useState } from 'react'
import type { AttachmentRecord, PhotoRole } from '../../../../shared/field'
import { BurstCameraModal } from '../../../shared/components/BurstCameraModal'
import { ConfirmDeleteModal } from '../../../shared/components/ConfirmDeleteModal'
import { Icon } from '../../../shared/components/Icon'
import { errorMessage, uploadAttachmentFile } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { softDeleteEntity } from '../../../shared/lib/trashClient'
import { createRequestId } from '../domain/observationStatus'
import { PhotoAnnotatorModal } from './PhotoAnnotatorModal'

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
  photoRole,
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
  photoRole?: PhotoRole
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
  const [annotating, setAnnotating] = useState<AttachmentRecord | null>(null)
  const [burstCameraOpen, setBurstCameraOpen] = useState(false)
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null)
  const [modalError, setModalError] = useState('')
  const [busyAction, setBusyAction] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<AttachmentRecord | null>(null)
  const [deleteError, setDeleteError] = useState('')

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
        photoRole,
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

  async function saveAnnotatedBlob(target: AttachmentRecord, blob: Blob) {
    await uploadAttachmentFile<AttachmentRecord>({
      projectId,
      visitId: target.visitId ?? visitId,
      observationId: target.observationId ?? observationId,
      formSubmissionId: target.formSubmissionId ?? formSubmissionId,
      formFieldKey: target.formFieldKey ?? formFieldKey,
      formContextKey: target.formContextKey ?? formContextKey,
      photoRole: target.photoRole ?? photoRole,
      watermark: false,
      replaceAttachmentId: target.id,
      clientRequestId: createRequestId(),
      caption: target.caption ?? undefined,
      file: blob,
      filename: target.originalFilename ?? 'annotated.png',
    })
    setAnnotating(null)
    setPreview(null)
    onChanged()
  }

  function handleSelectedFiles(fileList: FileList | readonly File[] | null, replaceAttachmentId?: string) {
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

  async function handleConfirmDeletePhoto() {
    if (!deleteTarget) return
    setBusyAction(true)
    setDeleteError('')
    setModalError('')
    try {
      await softDeleteEntity('attachment', deleteTarget.id)
      setDeleteTarget(null)
      setPreview(null)
      onChanged()
    } catch (err) {
      setDeleteError(errorMessage(err))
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
            className="hidden"
            style={{ display: 'none' }}
            aria-hidden="true"
            tabIndex={-1}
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
            className="hidden"
            style={{ display: 'none' }}
            aria-hidden="true"
            tabIndex={-1}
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
            className="hidden"
            style={{ display: 'none' }}
            aria-hidden="true"
            tabIndex={-1}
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
            onClick={() => setBurstCameraOpen(true)}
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
            <div key={attachment.id} className="photo-thumb-wrap">
              <button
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
              {attachment.canEdit && (
                <button
                  type="button"
                  className="photo-annotate-chip"
                  onClick={() => setAnnotating(attachment)}
                  aria-label={`تأشير على الصورة ${index + 1}`}
                >
                  <Icon name="pen" />
                  <span>تأشير</span>
                </button>
              )}
            </div>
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
            <div className="form-actions">
              {preview.canEdit && (
                <>
                  <button
                    type="button"
                    className="button-link compact-btn"
                    disabled={busyAction}
                    onClick={() => {
                      const target = preview
                      setPreview(null)
                      setAnnotating(target)
                    }}
                  >
                    <Icon name="pen" />
                    <span>تأشير</span>
                  </button>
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
                </>
              )}
              <button
                type="button"
                className="button-danger"
                disabled={busyAction}
                onClick={() => {
                  setDeleteError('')
                  setDeleteTarget(preview)
                }}
              >
                🗑️ حذف الصورة
              </button>
            </div>
          </div>
        </div>
      )}

      {annotating && (
        <PhotoAnnotatorModal
          imageSrc={`/api/attachments/${encodeURIComponent(annotating.id)}/content`}
          filename={annotating.originalFilename || 'صورة'}
          onCancel={() => setAnnotating(null)}
          onSave={(blob) => saveAnnotatedBlob(annotating, blob)}
        />
      )}

      <BurstCameraModal
        open={burstCameraOpen}
        sectionBadge={label}
        onConfirm={(files) => handleSelectedFiles(files)}
        onClose={() => setBurstCameraOpen(false)}
        onFallbackCapture={() => cameraRef.current?.click()}
      />

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        itemName={deleteTarget?.originalFilename || 'صورة مرفقة'}
        itemContext={deleteTarget ? `${label} · ${formatSaudiDateTime(deleteTarget.createdAt)}` : ''}
        thumbnailUrl={deleteTarget ? `/api/attachments/${encodeURIComponent(deleteTarget.id)}/content` : undefined}
        requireCheckbox={false}
        busy={busyAction}
        error={deleteError}
        onConfirm={() => handleConfirmDeletePhoto()}
        onCancel={() => {
          if (!busyAction) setDeleteTarget(null)
        }}
      />
    </div>
  )
}
