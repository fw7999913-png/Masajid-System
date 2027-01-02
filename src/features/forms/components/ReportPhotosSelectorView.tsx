import { useState } from 'react'
import type { V17PhotoDensity } from '../../../../shared/forms'
import { Icon } from '../../../shared/components/Icon'
import { formatNumber } from '../../../shared/lib/formatNumber'
import {
  formatSlashDate,
  type BatchPhotoGroup,
  type IndexedPdfPhoto,
} from '../domain/v17FormState'

export function ReportPhotosSelectorView({
  canEdit,
  isMultiBatchMode,
  activeBatchName,
  allBatchPhotos,
  batchSelectedKeys,
  allGroups,
  finalSelectedKeys,
  photoDensity,
  onChangeDensity,
  onChangeBatchSelection,
  onChangeFinalSelection,
  onUpdatePhotoCaption,
  onPreviewPhoto,
  onOpenReport,
}: {
  canEdit: boolean
  isMultiBatchMode: boolean
  activeBatchName: string
  allBatchPhotos: readonly IndexedPdfPhoto[]
  batchSelectedKeys: readonly string[] | undefined
  allGroups: readonly BatchPhotoGroup[]
  finalSelectedKeys: readonly string[] | undefined
  photoDensity: V17PhotoDensity
  onChangeDensity: (density: V17PhotoDensity) => void
  onChangeBatchSelection: (keys: string[]) => void
  onChangeFinalSelection: (keys: string[]) => void
  onUpdatePhotoCaption: (photo: IndexedPdfPhoto, caption: string) => void
  onPreviewPhoto: (photo: IndexedPdfPhoto) => void
  onOpenReport: (target: 'batch_pdf' | 'final_pdf') => void
}) {
  const [scope, setScope] = useState<'batch' | 'final'>('batch')

  const effectiveBatchOrder: string[] =
    batchSelectedKeys !== undefined
      ? batchSelectedKeys.filter((k) => allBatchPhotos.some((p) => p.photoKey === k))
      : allBatchPhotos.map((p) => p.photoKey)

  const allConsolidatedPhotos = allGroups.flatMap((g) => g.photos)
  const effectiveFinalOrder: string[] =
    finalSelectedKeys !== undefined
      ? finalSelectedKeys.filter((k) => allConsolidatedPhotos.some((p) => p.photoKey === k))
      : allConsolidatedPhotos.map((p) => p.photoKey)

  const activeOrder = scope === 'batch' ? effectiveBatchOrder : effectiveFinalOrder
  const activeSet = new Set(activeOrder)
  const activePhotoPool = scope === 'batch' ? allBatchPhotos : allConsolidatedPhotos
  const photoByKey = new Map(activePhotoPool.map((p) => [p.photoKey, p]))

  function updateActiveOrder(next: string[]) {
    if (!canEdit) return
    if (scope === 'batch') onChangeBatchSelection(next)
    else onChangeFinalSelection(next)
  }

  function togglePhoto(photoKey: string) {
    if (!canEdit) return
    if (activeSet.has(photoKey)) {
      updateActiveOrder(activeOrder.filter((k) => k !== photoKey))
    } else {
      updateActiveOrder([...activeOrder, photoKey])
    }
  }

  function moveSelected(index: number, delta: -1 | 1) {
    if (!canEdit) return
    const target = index + delta
    if (target < 0 || target >= activeOrder.length) return
    const next = [...activeOrder]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved!)
    updateActiveOrder(next)
  }

  function selectAll() {
    if (!canEdit) return
    updateActiveOrder(activePhotoPool.map((p) => p.photoKey))
  }

  function clearAll() {
    if (!canEdit) return
    updateActiveOrder([])
  }

  return (
    <div className="fe-photos-tab no-print">
      <div className="fe-photos-tab-head">
        <div>
          <h2>تحديد وترتيب صور التقرير الرسمي (A4)</h2>
          <p className="fe-photos-tab-sub">
            اختر الصور التي ستظهر في ملف التقرير الرسمي ورتّبها وأضف وصفًا مختصرًا؛ الصور غير المحددة تبقى محفوظة بأمان في أرشيف الدفعة كمرجع داخلي دون حذف.
          </p>
        </div>

        <div className="fe-photos-tab-controls">
          {isMultiBatchMode && (
            <div className="fe-segmented" role="tablist" aria-label="نطاق تحديد الصور">
              <button
                type="button"
                role="tab"
                className={`fe-segmented-btn${scope === 'batch' ? ' is-active' : ''}`}
                aria-selected={scope === 'batch'}
                onClick={() => setScope('batch')}
              >
                تقرير {activeBatchName} ({formatNumber(effectiveBatchOrder.length)}/{formatNumber(allBatchPhotos.length)})
              </button>
              <button
                type="button"
                role="tab"
                className={`fe-segmented-btn${scope === 'final' ? ' is-active' : ''}`}
                aria-selected={scope === 'final'}
                onClick={() => setScope('final')}
              >
                التقرير النهائي الشامل ({formatNumber(effectiveFinalOrder.length)}/{formatNumber(allConsolidatedPhotos.length)})
              </button>
            </div>
          )}

          <button
            type="button"
            className="fe-btn fe-btn--primary"
            onClick={() => onOpenReport(scope === 'final' ? 'final_pdf' : 'batch_pdf')}
          >
            معاينة التقرير بالصور المحددة ({formatNumber(activeOrder.length)})
          </button>
        </div>
      </div>

      {/* Density & Bulk Selection Bar */}
      <div className="fe-photos-toolbar">
        <div className="fe-density-group">
          <span className="fe-density-label">توزيع الصور في صفحة A4:</span>
          <div className="fe-density-pills">
            {(
              [
                { value: 4, label: '4 صور/صفحة (2×2)' },
                { value: 8, label: '8 صور/صفحة (2×4)' },
                { value: 12, label: '12 صورة/صفحة (3×4)' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`fe-density-btn${photoDensity === opt.value ? ' is-active' : ''}`}
                aria-pressed={photoDensity === opt.value}
                onClick={() => onChangeDensity(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {canEdit && activePhotoPool.length > 0 && (
          <div className="fe-final-picker-bulk">
            <button type="button" className="fe-btn fe-btn--subtle" onClick={selectAll}>
              تحديد الكل ({formatNumber(activePhotoPool.length)})
            </button>
            <button type="button" className="fe-btn fe-btn--subtle" onClick={clearAll}>
              إلغاء الكل
            </button>
          </div>
        )}
      </div>

      {activePhotoPool.length === 0 ? (
        <div className="fe-empty-box">
          <p>لا توجد صور مرفقة بعد في {scope === 'batch' ? activeBatchName : 'دفعات الاستمارة'}. التقط صورًا من بنود الفحص أو اسحبها من الزيارات اليومية أولًا.</p>
        </div>
      ) : (
        <>
          {/* Selected & Ordered Strip (Shows exact ص1, ص2... sequence + caption editing + reorder) */}
          {activeOrder.length > 0 && (
            <section className="fe-selected-order-card" aria-label="ترتيب الصور المختارة للتقرير">
              <div className="fe-selected-order-head">
                <strong>الصور المختارة للتقرير الرسمي ({formatNumber(activeOrder.length)})</strong>
                <span>ستظهر بهذا الترتيب تمامًا مع شارات ص1، ص2… داخل جدول البنود</span>
              </div>
              <div className="fe-selected-order-list">
                {activeOrder.map((key, idx) => {
                  const photo = photoByKey.get(key)
                  if (!photo) return null
                  return (
                    <div key={key} className="fe-selected-order-item">
                      <span className="fe-order-badge">ص{formatNumber(idx + 1)}</span>
                      <button
                        type="button"
                        className="fe-order-thumb-btn"
                        onClick={() => onPreviewPhoto(photo)}
                        title="معاينة الصورة"
                      >
                        <img src={photo.imageUrl} alt={photo.caption} loading="lazy" />
                      </button>
                      <div className="fe-order-meta">
                        <div className="fe-order-tags">
                          <span className="fe-order-item-tag">{photo.itemBadge}</span>
                          {scope === 'final' && photo.batchLabel && (
                            <span className="fe-order-batch-tag">{photo.batchLabel}</span>
                          )}
                          <span className="fe-order-date" dir="ltr">{formatSlashDate(photo.dateLabel)}</span>
                        </div>
                        <input
                          type="text"
                          className="fe-order-caption-input"
                          maxLength={160}
                          disabled={!canEdit}
                          placeholder={photo.caption}
                          value={photo.customCaption}
                          aria-label={`وصف الصورة ص${idx + 1}`}
                          onChange={(e) => onUpdatePhotoCaption(photo, e.target.value)}
                        />
                      </div>
                      {canEdit && (
                        <div className="fe-order-actions">
                          <button
                            type="button"
                            className="fe-icon-square-btn"
                            disabled={idx === 0}
                            aria-label={`تقديم ص${idx + 1}`}
                            onClick={() => moveSelected(idx, -1)}
                          >
                            <Icon name="arrowUp" />
                          </button>
                          <button
                            type="button"
                            className="fe-icon-square-btn"
                            disabled={idx === activeOrder.length - 1}
                            aria-label={`تأخير ص${idx + 1}`}
                            onClick={() => moveSelected(idx, 1)}
                          >
                            <Icon name="arrowDown" />
                          </button>
                          <button
                            type="button"
                            className="fe-icon-square-btn fe-icon-square-btn--muted"
                            aria-label={`إزالة ص${idx + 1} من التقرير فقط`}
                            title="استبعاد من التقرير (تبقى محفوظة في الأرشيف)"
                            onClick={() => togglePhoto(key)}
                          >
                            <Icon name="close" />
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </section>
          )}

          {/* Full Archive Gallery Grid (toggle photos in/out of report) */}
          <section className="fe-archive-gallery-card" aria-label="جميع صور الأرشيف">
            <div className="fe-selected-order-head">
              <strong>جميع صور {scope === 'batch' ? activeBatchName : 'الدفعات'} ({formatNumber(activePhotoPool.length)})</strong>
              <span>اضغط على أي صورة لإدراجها أو استبعادها من التقرير الرسمي</span>
            </div>

            {scope === 'final' ? (
              <div className="fe-final-picker-groups">
                {allGroups.map((group) => (
                  <div key={group.batchId} className="fe-final-picker-group">
                    <div className="fe-final-picker-group-head">
                      <strong>
                        {group.batchName}
                        {group.batchDate ? ` (${formatSlashDate(group.batchDate)})` : ''}
                      </strong>
                      <span className="fe-final-picker-group-meta">
                        {formatNumber(group.photos.filter((p) => activeSet.has(p.photoKey)).length)} /{' '}
                        {formatNumber(group.photos.length)} مختارة
                      </span>
                    </div>
                    {group.photos.length === 0 ? (
                      <p className="fe-photo-tray-empty">لا توجد صور في هذه الدفعة.</p>
                    ) : (
                      <div className="fe-final-picker-grid">
                        {group.photos.map((photo) => {
                          const orderIdx = activeOrder.indexOf(photo.photoKey)
                          const isSelected = orderIdx >= 0
                          return (
                            <label
                              key={photo.photoKey}
                              className={`fe-final-picker-card${isSelected ? ' is-selected' : ''}`}
                            >
                              <input
                                type="checkbox"
                                checked={isSelected}
                                disabled={!canEdit}
                                onChange={() => togglePhoto(photo.photoKey)}
                              />
                              <div className="fe-final-picker-thumb">
                                <img src={photo.imageUrl} alt={photo.caption} loading="lazy" />
                                <span className="fe-final-picker-badge">
                                  {isSelected ? `ص${formatNumber(orderIdx + 1)}` : 'أرشيف'}
                                </span>
                                <span className="fe-final-picker-item-tag">{photo.itemBadge}</span>
                              </div>
                              <span className="fe-final-picker-caption">{photo.caption}</span>
                            </label>
                          )
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="fe-final-picker-grid">
                {allBatchPhotos.map((photo) => {
                  const orderIdx = activeOrder.indexOf(photo.photoKey)
                  const isSelected = orderIdx >= 0
                  return (
                    <label
                      key={photo.photoKey}
                      className={`fe-final-picker-card${isSelected ? ' is-selected' : ''}`}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        disabled={!canEdit}
                        onChange={() => togglePhoto(photo.photoKey)}
                      />
                      <div className="fe-final-picker-thumb">
                        <img src={photo.imageUrl} alt={photo.caption} loading="lazy" />
                        <span className="fe-final-picker-badge">
                          {isSelected ? `ص${formatNumber(orderIdx + 1)}` : 'أرشيف داخلي'}
                        </span>
                        <span className="fe-final-picker-item-tag">{photo.itemBadge}</span>
                      </div>
                      <span className="fe-final-picker-caption">{photo.caption}</span>
                    </label>
                  )
                })}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}
