// Tab 2: Fast Sorting Desk ("طاولة الفرز السريع") — Focus Mode (with keyboard shortcuts 1-9, S, X, Enter/Arrows)
// and Grid Mode (cumulative multi-photo bulk section assignment), 0 emojis.
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CONTRACTOR_DEFECTS_SECTION_ID,
  QUICK_SHOTS_SECTION_ID,
} from '../../../../shared/dailyVisit'
import {
  resolveSectionLabel,
  type ResolvedPhotoItem,
} from '../../../../shared/rafidSorting'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { formatSaudiShortTime } from '../domain/dailyVisitState'
import {
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconEyeOff,
  IconFocus,
  IconGrid,
  IconLock,
  IconStar,
} from './RafidStationIcons'

export type SortDeskMode = 'focus' | 'grid'
export type SortDeskFilter = 'pending' | 'multi' | 'unclassified' | 'all'

export interface SortSectionOption {
  id: string
  label: string
}

export interface RafidSortingDeskProps {
  allPhotos: readonly ResolvedPhotoItem[]
  sectionOptions: readonly SortSectionOption[]
  labelMap: ReadonlyMap<string, string>
  initialFocusPhotoId?: string | null
  busy: boolean
  onUpdatePhoto: (
    photo: ResolvedPhotoItem,
    patch: {
      sections?: string[]
      primarySection?: string | null
      isStarred?: boolean
      isExcluded?: boolean
      sortStatus?: 'pending' | 'sorted'
    },
  ) => Promise<void> | void
  onBulkUpdatePhotos: (
    photos: readonly ResolvedPhotoItem[],
    patch: {
      addSections?: string[]
      removeSections?: string[]
      isStarred?: boolean
      isExcluded?: boolean
    },
  ) => Promise<void> | void
  onPreviewPhoto: (photo: ResolvedPhotoItem) => void
}

function getConcreteRafidSections(sections: readonly string[]): string[] {
  return sections.filter((s) => s !== QUICK_SHOTS_SECTION_ID && s !== CONTRACTOR_DEFECTS_SECTION_ID)
}

export function RafidSortingDesk({
  allPhotos,
  sectionOptions,
  labelMap,
  initialFocusPhotoId,
  busy,
  onUpdatePhoto,
  onBulkUpdatePhotos,
  onPreviewPhoto,
}: RafidSortingDeskProps) {
  const [mode, setMode] = useState<SortDeskMode>('focus')
  const [filter, setFilter] = useState<SortDeskFilter>(() => {
    if (initialFocusPhotoId) return 'all'
    const hasPending = allPhotos.some((p) => !p.isExcluded && p.sortStatus === 'pending')
    return hasPending ? 'pending' : 'all'
  })
  const [focusedId, setFocusedId] = useState<string>(initialFocusPhotoId ?? '')
  const [gridSelectedIds, setGridSelectedIds] = useState<string[]>([])
  const [bulkPickedSections, setBulkPickedSections] = useState<string[]>([])

  // Progress counts
  const totalPhotos = allPhotos.length
  const sortedPhotos = allPhotos.filter((p) => p.sortStatus === 'sorted' || p.isExcluded).length
  const progressPct = totalPhotos > 0 ? Math.round((sortedPhotos / totalPhotos) * 100) : 100

  const filterCounts = useMemo(() => {
    let pending = 0
    let multi = 0
    let unclassified = 0
    for (const p of allPhotos) {
      const concrete = getConcreteRafidSections(p.sections)
      if (!p.isExcluded && p.sortStatus === 'pending') pending += 1
      if (concrete.length > 1) multi += 1
      if (concrete.length === 0 && !p.isInternal) unclassified += 1
    }
    return { pending, multi, unclassified, all: allPhotos.length }
  }, [allPhotos])

  const filteredPhotos = useMemo(() => {
    return allPhotos.filter((p) => {
      const concrete = getConcreteRafidSections(p.sections)
      if (filter === 'pending') return !p.isExcluded && p.sortStatus === 'pending'
      if (filter === 'multi') return concrete.length > 1
      if (filter === 'unclassified') return concrete.length === 0 && !p.isInternal
      return true
    })
  }, [allPhotos, filter])

  const activeFocusIndex = useMemo(() => {
    if (filteredPhotos.length === 0) return -1
    if (focusedId) {
      const idx = filteredPhotos.findIndex((p) => p.attachment.id === focusedId)
      if (idx >= 0) return idx
    }
    return 0
  }, [filteredPhotos, focusedId])

  const activePhoto: ResolvedPhotoItem | null =
    activeFocusIndex >= 0 ? filteredPhotos[activeFocusIndex] ?? null : null

  const goRelative = useCallback(
    (delta: number) => {
      if (filteredPhotos.length === 0) return
      const nextIdx = (activeFocusIndex + delta + filteredPhotos.length) % filteredPhotos.length
      const next = filteredPhotos[nextIdx]
      if (next) setFocusedId(next.attachment.id)
    },
    [filteredPhotos, activeFocusIndex],
  )

  const handleToggleSectionOnActive = useCallback(
    (sectionId: string) => {
      if (!activePhoto || !activePhoto.attachment.canEdit) return
      const existing = activePhoto.sections.filter((s) => s !== QUICK_SHOTS_SECTION_ID)
      const hasIt = existing.includes(sectionId)
      const nextSections = hasIt
        ? existing.filter((s) => s !== sectionId)
        : [...existing, sectionId]
      const normalized = nextSections.length > 0 ? nextSections : [QUICK_SHOTS_SECTION_ID]
      const concrete = getConcreteRafidSections(normalized)
      const nextPrimary =
        activePhoto.primarySection && normalized.includes(activePhoto.primarySection)
          ? activePhoto.primarySection
          : (concrete[0] ?? normalized[0] ?? null)
      void onUpdatePhoto(activePhoto, {
        sections: normalized,
        primarySection: nextPrimary,
        sortStatus: normalized.some((s) => s !== QUICK_SHOTS_SECTION_ID) ? 'sorted' : 'pending',
      })
    },
    [activePhoto, onUpdatePhoto],
  )

  // Keyboard shortcuts in Focus Mode (1-9 sections, S star, X exclude, Enter/Arrows next/prev)
  useEffect(() => {
    if (mode !== 'focus' || !activePhoto) return
    function onKeyDown(ev: KeyboardEvent) {
      const target = ev.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      if (ev.metaKey || ev.ctrlKey || ev.altKey) return

      if (ev.key >= '1' && ev.key <= '9') {
        const idx = Number(ev.key) - 1
        const opt = sectionOptions[idx]
        if (opt) {
          ev.preventDefault()
          handleToggleSectionOnActive(opt.id)
        }
        return
      }

      const lower = ev.key.toLowerCase()
      if (lower === 's') {
        if (!activePhoto?.attachment.canEdit) return
        ev.preventDefault()
        void onUpdatePhoto(activePhoto, { isStarred: !activePhoto.isStarred })
        return
      }
      if (lower === 'x') {
        if (!activePhoto?.attachment.canEdit) return
        ev.preventDefault()
        void onUpdatePhoto(activePhoto, { isExcluded: !activePhoto.isExcluded })
        return
      }
      if (ev.key === 'Enter' || ev.key === 'ArrowLeft') {
        ev.preventDefault()
        goRelative(1)
        return
      }
      if (ev.key === 'ArrowRight') {
        ev.preventDefault()
        goRelative(-1)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mode, activePhoto, sectionOptions, handleToggleSectionOnActive, onUpdatePhoto, goRelative])

  // Grid mode valid selection
  const validGridSelected = useMemo(
    () => gridSelectedIds.filter((id) => filteredPhotos.some((p) => p.attachment.id === id)),
    [gridSelectedIds, filteredPhotos],
  )
  const selectedGridPhotos = useMemo(
    () => filteredPhotos.filter((p) => validGridSelected.includes(p.attachment.id)),
    [filteredPhotos, validGridSelected],
  )

  function toggleGridPhoto(id: string) {
    setGridSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  function toggleBulkSection(secId: string) {
    setBulkPickedSections((prev) =>
      prev.includes(secId) ? prev.filter((s) => s !== secId) : [...prev, secId],
    )
  }

  async function handleApplyBulkSections() {
    if (selectedGridPhotos.length === 0 || bulkPickedSections.length === 0) return
    await onBulkUpdatePhotos(selectedGridPhotos, { addSections: bulkPickedSections })
    setBulkPickedSections([])
    setGridSelectedIds([])
  }

  const activeConcreteSections = activePhoto ? getConcreteRafidSections(activePhoto.sections) : []
  const showPrimaryPicker = activePhoto !== null && activeConcreteSections.length > 1

  return (
    <div className="rs-desk">
      {/* Progress & Controls Card */}
      <div className="rs-card rs-desk-top-card">
        <div className="rs-progress-head">
          <strong>
            تقدّم الفرز: تم فرز {formatNumber(sortedPhotos)} من {formatNumber(totalPhotos)} صورة
          </strong>
          <span className="rs-progress-pct">{formatNumber(progressPct)}%</span>
        </div>
        <div className="rs-progress-track" aria-hidden="true">
          <div className="rs-progress-fill" style={{ width: `${progressPct}%` }} />
        </div>

        <div className="rs-desk-toolbar">
          {/* Focus / Grid Switcher */}
          <div className="rs-mode-switch" role="group" aria-label="وضع عرض طاولة الفرز">
            <button
              type="button"
              className={`rs-mode-btn${mode === 'focus' ? ' is-active' : ''}`}
              aria-pressed={mode === 'focus'}
              onClick={() => setMode('focus')}
            >
              <IconFocus size={16} />
              <span>وضع التركيز (صورة بصورة)</span>
            </button>
            <button
              type="button"
              className={`rs-mode-btn${mode === 'grid' ? ' is-active' : ''}`}
              aria-pressed={mode === 'grid'}
              onClick={() => setMode('grid')}
            >
              <IconGrid size={16} />
              <span>وضع الشبكة (تحديد جماعي)</span>
            </button>
          </div>

          {/* Filter Pills */}
          <div className="rs-filter-row" role="group" aria-label="تصفية صور الفرز">
            {(
              [
                ['pending', `بانتظار الفرز (${formatNumber(filterCounts.pending)})`],
                ['multi', `متعددة الأقسام (${formatNumber(filterCounts.multi)})`],
                ['unclassified', `غير مصنّفة (${formatNumber(filterCounts.unclassified)})`],
                ['all', `الكل (${formatNumber(filterCounts.all)})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`rs-pill-filter${filter === key ? ' is-active' : ''}`}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Empty Filter State */}
      {filteredPhotos.length === 0 ? (
        <div className="rs-card rs-empty-box">
          <IconCheck size={28} />
          <h3>لا توجد صور ضمن هذا الفلتر</h3>
          <p>
            {filter === 'pending'
              ? 'جميع الصور مفروزة وجاهزة لحزمة رافد.'
              : 'جرّب التبديل إلى فلتر «الكل» لمراجعة جميع صور الزيارات.'}
          </p>
          {filter !== 'all' && (
            <button
              type="button"
              className="rs-btn rs-btn--mint rs-btn--sm"
              onClick={() => setFilter('all')}
            >
              عرض كل الصور ({formatNumber(filterCounts.all)})
            </button>
          )}
        </div>
      ) : mode === 'focus' && activePhoto ? (
        /* ================================================================
           FOCUS MODE (Single Large Photo + Multi-Select Sections + Shortcuts)
           ================================================================ */
        <div className="rs-focus-layout">
          {/* Large Image Stage */}
          <div className="rs-card rs-focus-viewer">
            <div className="rs-focus-image-box">
              <button
                type="button"
                className="rs-focus-img-trigger"
                onClick={() => onPreviewPhoto(activePhoto)}
              >
                <img
                  src={`/api/attachments/${encodeURIComponent(activePhoto.attachment.id)}/content`}
                  alt={activePhoto.attachment.caption || 'صورة ميدانية'}
                />
              </button>

              {/* Top Overlay Badges */}
              <div className="rs-focus-overlays-top">
                <div className="rs-focus-badges-right">
                  {activePhoto.zoom && <span className="rs-overlay-chip">{activePhoto.zoom}</span>}
                  <span className="rs-overlay-chip" dir="ltr">
                    {activePhoto.visitDateYmd}
                    {activePhoto.capturedAt ? ` · ${formatSaudiShortTime(activePhoto.capturedAt)}` : ''}
                  </span>
                </div>
                <button
                  type="button"
                  className={`rs-star-fab${activePhoto.isStarred ? ' is-starred' : ''}`}
                  aria-label={activePhoto.isStarred ? 'إزالة التمييز' : 'تمييز كصورة رئيسية'}
                  aria-pressed={activePhoto.isStarred}
                  disabled={!activePhoto.attachment.canEdit || busy}
                  onClick={() => void onUpdatePhoto(activePhoto, { isStarred: !activePhoto.isStarred })}
                >
                  <IconStar size={18} filled={activePhoto.isStarred} />
                </button>
              </div>

              {/* Bottom Overlay Pills */}
              <div className="rs-focus-overlays-bottom">
                <span className="rs-reason-chip-light">{activePhoto.visitReason}</span>
                {activePhoto.isExcluded ? (
                  <span className="rs-status-chip is-excluded">مستبعدة من رافد</span>
                ) : activePhoto.isInternal ? (
                  <span className="rs-status-chip is-internal">داخلي (مستبعدة من رافد)</span>
                ) : activePhoto.sortStatus === 'pending' ? (
                  <span className="rs-status-chip is-pending">بانتظار الفرز</span>
                ) : (
                  <span className="rs-status-chip is-sorted">مفروزة لرافد</span>
                )}
              </div>
            </div>

            {/* Navigation Footer */}
            <div className="rs-focus-nav">
              <button
                type="button"
                className="rs-btn rs-btn--outline rs-btn--sm"
                onClick={() => goRelative(-1)}
              >
                <IconChevronRight size={16} />
                <span>السابقة</span>
              </button>

              <span className="rs-focus-counter">
                صورة {formatNumber(activeFocusIndex + 1)} من {formatNumber(filteredPhotos.length)} • المشرف: {activePhoto.visit.createdByName}
              </span>

              <button
                type="button"
                className="rs-btn rs-btn--primary rs-btn--sm"
                onClick={() => goRelative(1)}
              >
                <span>التالية</span>
                <IconChevronLeft size={16} />
              </button>
            </div>
          </div>

          {/* Right/Side Controls Card: Multi-Select Sections + Primary Section + Actions */}
          <div className="rs-card rs-focus-controls">
            <div className="rs-focus-controls-head">
              <h3>تصنيف الصورة (يدعم اختيار أكثر من قسم)</h3>
              <span className="rs-kbd-hint">اختصارات: 1–9 للأقسام • S نجمة • X استبعاد • Enter للتالية</span>
            </div>

            <div className="rs-section-toggle-grid" role="group" aria-label="اختيار أقسام الصورة">
              {sectionOptions.map((opt, idx) => {
                const selected = activePhoto.sections.includes(opt.id)
                const isPrimary = activePhoto.primarySection === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`rs-sec-toggle-btn${selected ? ' is-selected' : ''}`}
                    aria-pressed={selected}
                    disabled={!activePhoto.attachment.canEdit || busy}
                    onClick={() => handleToggleSectionOnActive(opt.id)}
                  >
                    {idx < 9 && <span className="rs-kbd-num">{idx + 1}</span>}
                    <span className="rs-sec-toggle-label">{opt.label}</span>
                    {selected && (
                      <span className="rs-sec-check">
                        {isPrimary && activeConcreteSections.length > 1 ? 'رئيسي' : <IconCheck size={14} />}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>

            {/* Automatic Primary Section Selector Card (only when >1 concrete section selected) */}
            {showPrimaryPicker && (
              <div className="rs-primary-card" aria-label="اختيار القسم الرئيسي للصورة المشتركة">
                <div className="rs-primary-head">
                  <strong>القسم الرئيسي للصورة المشتركة</strong>
                  <span>يُستخدم عند اختيار وضع «مرة واحدة في القسم الرئيسي فقط»</span>
                </div>
                <div className="rs-primary-chips">
                  {activeConcreteSections.map((secId) => {
                    const isPrimary = activePhoto.primarySection === secId
                    return (
                      <button
                        key={secId}
                        type="button"
                        className={`rs-primary-chip${isPrimary ? ' is-active' : ''}`}
                        aria-pressed={isPrimary}
                        disabled={!activePhoto.attachment.canEdit || busy}
                        onClick={() => void onUpdatePhoto(activePhoto, { primarySection: secId })}
                      >
                        {isPrimary && <IconCheck size={14} />}
                        <span>{resolveSectionLabel(secId, labelMap)}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {/* Quick Status Actions: Star / Exclude / Internal */}
            <div className="rs-focus-action-row">
              <button
                type="button"
                className={`rs-action-pill${activePhoto.isStarred ? ' is-star-on' : ''}`}
                aria-pressed={activePhoto.isStarred}
                disabled={!activePhoto.attachment.canEdit || busy}
                onClick={() => void onUpdatePhoto(activePhoto, { isStarred: !activePhoto.isStarred })}
              >
                <IconStar size={15} filled={activePhoto.isStarred} />
                <span>صورة مميزة</span>
              </button>

              <button
                type="button"
                className={`rs-action-pill${activePhoto.isExcluded ? ' is-exclude-on' : ''}`}
                aria-pressed={activePhoto.isExcluded}
                disabled={!activePhoto.attachment.canEdit || busy}
                onClick={() => void onUpdatePhoto(activePhoto, { isExcluded: !activePhoto.isExcluded })}
              >
                <IconEyeOff size={15} />
                <span>{activePhoto.isExcluded ? 'مُستبعدة من رافد' : 'استبعاد من رافد'}</span>
              </button>

              <button
                type="button"
                className={`rs-action-pill rs-action-pill--internal${activePhoto.isInternal ? ' is-internal-on' : ''}`}
                aria-pressed={activePhoto.isInternal}
                disabled={!activePhoto.attachment.canEdit || busy}
                onClick={() => handleToggleSectionOnActive(CONTRACTOR_DEFECTS_SECTION_ID)}
              >
                <IconLock size={14} />
                <span>داخلي</span>
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* ================================================================
           GRID MODE (Multi-Select Cumulative Bulk Assignment)
           ================================================================ */
        <div className="rs-grid-wrap">
          <div className="rs-grid-bar">
            <div className="rs-grid-bar-left">
              <button
                type="button"
                className="rs-btn rs-btn--outline rs-btn--sm"
                onClick={() =>
                  setGridSelectedIds(
                    validGridSelected.length === filteredPhotos.length
                      ? []
                      : filteredPhotos.map((p) => p.attachment.id),
                  )
                }
              >
                {validGridSelected.length === filteredPhotos.length ? 'إلغاء تحديد الكل' : 'تحديد الكل'}
              </button>
              <span className="rs-grid-count">
                محدد: <strong>{formatNumber(validGridSelected.length)}</strong> من {formatNumber(filteredPhotos.length)} صورة
              </span>
            </div>
          </div>

          {/* Sticky Bulk Action Bar */}
          {selectedGridPhotos.length > 0 && (
            <div className="rs-card rs-bulk-bar" aria-label="إجراءات التعديل الجماعي">
              <div className="rs-bulk-head">
                <strong>إضافة أقسام جماعيًا ({formatNumber(selectedGridPhotos.length)} صور) — إضافة تراكمية دون مسح الأقسام الحالية:</strong>
              </div>
              <div className="rs-bulk-sections">
                {sectionOptions.map((opt) => {
                  const picked = bulkPickedSections.includes(opt.id)
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`rs-bulk-chip${picked ? ' is-active' : ''}`}
                      aria-pressed={picked}
                      onClick={() => toggleBulkSection(opt.id)}
                    >
                      {picked && <IconCheck size={13} />}
                      <span>{opt.label}</span>
                    </button>
                  )
                })}
              </div>
              <div className="rs-bulk-actions">
                <button
                  type="button"
                  className="rs-btn rs-btn--primary rs-btn--sm"
                  disabled={bulkPickedSections.length === 0 || busy}
                  onClick={() => void handleApplyBulkSections()}
                >
                  <IconCheck size={15} />
                  <span>تطبيق الإضافة الجماعية ({formatNumber(bulkPickedSections.length)} أقسام)</span>
                </button>
                <button
                  type="button"
                  className="rs-btn rs-btn--mint rs-btn--sm"
                  disabled={busy}
                  onClick={() => {
                    void onBulkUpdatePhotos(selectedGridPhotos, { isStarred: true })
                    setGridSelectedIds([])
                  }}
                >
                  <IconStar size={14} filled />
                  <span>تمييز بنجمة</span>
                </button>
                <button
                  type="button"
                  className="rs-btn rs-btn--outline rs-btn--sm"
                  disabled={busy}
                  onClick={() => {
                    void onBulkUpdatePhotos(selectedGridPhotos, { isExcluded: true })
                    setGridSelectedIds([])
                  }}
                >
                  <IconEyeOff size={14} />
                  <span>استبعاد جماعي</span>
                </button>
                <button
                  type="button"
                  className="rs-btn rs-btn--blush rs-btn--sm"
                  disabled={busy}
                  onClick={() => {
                    void onBulkUpdatePhotos(selectedGridPhotos, {
                      addSections: [CONTRACTOR_DEFECTS_SECTION_ID],
                    })
                    setGridSelectedIds([])
                  }}
                >
                  <IconLock size={14} />
                  <span>وسم كـ داخلي</span>
                </button>
              </div>
            </div>
          )}

          {/* Photo Grid */}
          <div className="rs-photo-grid">
            {filteredPhotos.map((photo) => {
              const isSelected = validGridSelected.includes(photo.attachment.id)
              const concrete = getConcreteRafidSections(photo.sections)
              return (
                <div
                  key={photo.attachment.id}
                  className={`rs-grid-card${isSelected ? ' is-selected' : ''}${photo.isExcluded ? ' is-excluded' : ''}`}
                >
                  <div className="rs-grid-thumb">
                    <button
                      type="button"
                      className="rs-grid-img-btn"
                      onClick={() => toggleGridPhoto(photo.attachment.id)}
                    >
                      <img
                        src={`/api/attachments/${encodeURIComponent(photo.attachment.id)}/content`}
                        alt={photo.attachment.caption || 'صورة ميدانية'}
                        loading="lazy"
                      />
                    </button>

                    <button
                      type="button"
                      className={`rs-grid-check${isSelected ? ' is-checked' : ''}`}
                      aria-label={isSelected ? 'إلغاء تحديد الصورة' : 'تحديد الصورة'}
                      aria-pressed={isSelected}
                      onClick={() => toggleGridPhoto(photo.attachment.id)}
                    >
                      {isSelected && <IconCheck size={13} />}
                    </button>

                    {photo.isStarred && (
                      <span className="rs-grid-star" aria-label="صورة مميزة">
                        <IconStar size={13} filled />
                      </span>
                    )}

                    <span className="rs-grid-date" dir="ltr">
                      {photo.visitDateYmd}
                    </span>
                  </div>

                  <div className="rs-grid-meta">
                    <div className="rs-grid-tags">
                      {photo.isExcluded && <span className="rs-mini-tag is-excluded">مستبعدة</span>}
                      {photo.isInternal && <span className="rs-mini-tag is-internal">داخلي</span>}
                      {concrete.length === 0 && !photo.isInternal && (
                        <span className="rs-mini-tag is-pending">بانتظار الفرز</span>
                      )}
                      {concrete.map((sid) => (
                        <span key={sid} className="rs-mini-tag">
                          {resolveSectionLabel(sid, labelMap)}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
