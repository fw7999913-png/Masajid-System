// Reusable immediate photo picker (camera + gallery) with live thumbnail previews before saving.
// Eliminates "save first before taking photos" friction across Daily Follow-Up, Engineering Forms, and Observations.
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { BurstCameraModal } from '../../../shared/components/BurstCameraModal'
import { Icon } from '../../../shared/components/Icon'

export function PendingPhotoPicker({
  files,
  onAdd,
  onRemove,
  label,
  disabled = false,
  compact = false,
  hideActionButtons = false,
  externalGalleryRef,
  externalCameraRef,
}: {
  files: readonly File[]
  onAdd: (added: File[]) => void
  onRemove: (index: number) => void
  label: string
  disabled?: boolean
  compact?: boolean
  hideActionButtons?: boolean
  externalGalleryRef?: React.RefObject<HTMLInputElement | null>
  externalCameraRef?: React.RefObject<HTMLInputElement | null>
}) {
  const baseId = useId()
  const internalCameraRef = useRef<HTMLInputElement>(null)
  const internalGalleryRef = useRef<HTMLInputElement>(null)
  const cameraRef = externalCameraRef ?? internalCameraRef
  const galleryRef = externalGalleryRef ?? internalGalleryRef
  const [burstCameraOpen, setBurstCameraOpen] = useState(false)

  const previews = useMemo(
    () => files.map((file) => ({ file, url: URL.createObjectURL(file) })),
    [files],
  )

  useEffect(() => {
    return () => {
      for (const item of previews) URL.revokeObjectURL(item.url)
    }
  }, [previews])

  return (
    <div className="pending-photo-picker" aria-label={label}>
      <input
        ref={cameraRef}
        id={`${baseId}-camera`}
        className="hidden"
        style={{ display: 'none' }}
        aria-hidden="true"
        tabIndex={-1}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        disabled={disabled}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onAdd(Array.from(e.target.files))
          }
          e.target.value = ''
        }}
      />
      <input
        ref={galleryRef}
        id={`${baseId}-gallery`}
        className="hidden"
        style={{ display: 'none' }}
        aria-hidden="true"
        tabIndex={-1}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        multiple
        disabled={disabled}
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onAdd(Array.from(e.target.files))
          }
          e.target.value = ''
        }}
      />

      {!hideActionButtons && (
        <div className="photo-actions">
          <button
            type="button"
            className={`button-secondary photo-btn${compact ? ' compact-btn' : ''}`}
            disabled={disabled}
            onClick={() => setBurstCameraOpen(true)}
            aria-label={`التقاط صورة بالكاميرا — ${label}`}
          >
            <Icon name="camera" />
            <span>التقاط صورة</span>
          </button>
          <button
            type="button"
            className={`button-secondary photo-btn${compact ? ' compact-btn' : ''}`}
            disabled={disabled}
            onClick={() => galleryRef.current?.click()}
            aria-label={`إرفاق صور من الجهاز — ${label}`}
          >
            <Icon name="photo" />
            <span>إرفاق صور</span>
          </button>
        </div>
      )}

      {previews.length > 0 && (
        <div className="pending-thumbs-grid" role="list" aria-label={`الصور المحددة للرفع (${previews.length})`}>
          {previews.map((item, idx) => (
            <div key={`${item.file.name}-${item.file.size}-${idx}`} className="pending-thumb-card" role="listitem">
              <img className="pending-thumb-img" src={item.url} alt={`معاينة صورة ${idx + 1}: ${item.file.name}`} />
              <div className="pending-thumb-foot">
                <span className="pending-thumb-name" title={item.file.name}>{item.file.name}</span>
                <button
                  type="button"
                  className="pending-thumb-remove"
                  disabled={disabled}
                  aria-label={`إزالة الصورة ${item.file.name}`}
                  onClick={() => onRemove(idx)}
                >
                  ×
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <BurstCameraModal
        open={burstCameraOpen}
        sectionBadge={label}
        onConfirm={(captured) => onAdd(captured)}
        onClose={() => setBurstCameraOpen(false)}
        onFallbackCapture={() => cameraRef.current?.click()}
      />
    </div>
  )
}
