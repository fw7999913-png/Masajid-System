// Main 3-Tab Rafid Sorting Station (Desktop-First with Mobile Bottom Bar + Bottom Sheet, 0 emojis).
// Mounted cleanly in DailyFollowUpPage Tab 2 ("سجل الزيارات وتجهيز رافد") without touching Tab 1 (Instant Field Visit).
import { useMemo, useState } from 'react'
import type { AttachmentRecord, VisitRecord } from '../../../../shared/field'
import type { ProjectRecord } from '../../../../shared/projects'
import {
  buildRafidBasketPlan,
  buildUtf8ZipBytes,
  computeUpdatedPhotoSorting,
  resolveVisitSortingSummary,
  sanitizeFolderOrFileSegment,
  type ResolvedPhotoItem,
  type SharedPhotoMode,
  type Utf8ZipEntry,
} from '../../../../shared/rafidSorting'
import { api, errorMessage } from '../../../shared/lib/api'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { copyTextToClipboard } from '../../../shared/lib/whatsappSummary'
import { RafidArchiveAndInternal } from './RafidArchiveAndInternal'
import { RafidBasketPanel } from './RafidBasketPanel'
import { RafidSortingDesk, type SortSectionOption } from './RafidSortingDesk'
import {
  IconCheck,
  IconCheckCircle,
  IconClose,
  IconLayers,
  IconPackage,
  IconShieldCheck,
  IconSliders,
  IconTrash,
} from './RafidStationIcons'

type StationTab = 'visits_basket' | 'sorting_desk' | 'archive_internal'
type VisitLogFilter = 'all' | 'new' | 'exported'

export interface RafidSortingStationProps {
  project: ProjectRecord
  visits: readonly VisitRecord[]
  sectionOptions: readonly SortSectionOption[]
  activeVisitId?: string
  canCreateNewVisit: boolean
  onStartNewVisit: () => void
  onRequestDeleteVisit: (visit: VisitRecord) => void
  onPreviewImage: (payload: { url: string; title: string; badge: string }) => void
  onToast: (msg: string) => void
}

function formatArabicVisitDate(iso: string): string {
  try {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return iso.slice(0, 10)
    return new Intl.DateTimeFormat('ar-SA', {
      timeZone: 'Asia/Riyadh',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(d)
  } catch {
    return iso.slice(0, 10)
  }
}

function triggerDownloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export function RafidSortingStation({
  project,
  visits,
  sectionOptions,
  activeVisitId,
  canCreateNewVisit,
  onStartNewVisit,
  onRequestDeleteVisit,
  onPreviewImage,
  onToast,
}: RafidSortingStationProps) {
  const mosqueName = project.mosqueName || project.name

  const [stationTab, setStationTab] = useState<StationTab>('visits_basket')
  const [visitFilter, setVisitFilter] = useState<VisitLogFilter>('all')
  const [sharedMode, setSharedMode] = useState<SharedPhotoMode>('duplicate')
  const [starredOnly, setStarredOnly] = useState(false)
  const [mobileBasketOpen, setMobileBasketOpen] = useState(false)
  const [focusPhotoId, setFocusPhotoId] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<'' | 'zip' | 'pdf' | 'mark'>('')
  const [sortingBusy, setSortingBusy] = useState(false)
  const [stationError, setStationError] = useState('')
  const [postExportPromptOpen, setPostExportPromptOpen] = useState(false)

  // Optimistic local overrides so Focus/Grid sorting updates Live Basket & Archive immediately
  const [attOverrides, setAttOverrides] = useState<Record<string, Partial<AttachmentRecord>>>({})
  const [visitOverrides, setVisitOverrides] = useState<
    Record<string, { rafidStatus?: 'new' | 'exported'; internalStatus?: 'open' | 'resolved' }>
  >({})

  const labelMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const opt of sectionOptions) map.set(opt.id, opt.label)
    return map
  }, [sectionOptions])

  const labelRecord = useMemo(() => {
    const out: Record<string, string> = {}
    for (const opt of sectionOptions) out[opt.id] = opt.label
    return out
  }, [sectionOptions])

  // Merge server visits with optimistic overrides cleanly
  const effectiveVisits = useMemo(() => {
    return visits.map((v) => {
      const vOv = visitOverrides[v.id]
      const mapAtt = (a: AttachmentRecord): AttachmentRecord => {
        const aOv = attOverrides[a.id]
        return aOv ? { ...a, ...aOv } : a
      }
      return {
        ...v,
        ...(vOv?.rafidStatus ? { rafidStatus: vOv.rafidStatus } : {}),
        ...(vOv?.internalStatus ? { internalStatus: vOv.internalStatus } : {}),
        attachments: (v.attachments ?? []).map(mapAtt),
        observations: (v.observations ?? []).map((o) => ({
          ...o,
          attachments: (o.attachments ?? []).map(mapAtt),
        })),
      }
    })
  }, [visits, attOverrides, visitOverrides])

  const visitSummaries = useMemo(
    () => effectiveVisits.map((v) => resolveVisitSortingSummary(v, labelMap)),
    [effectiveVisits, labelMap],
  )

  const allPhotos = useMemo(
    () => visitSummaries.flatMap((vs) => vs.photos),
    [visitSummaries],
  )

  // Default selected visits: activeVisitId if provided, else all unexported visits (up to 10)
  const [selectedVisitIdsState, setSelectedVisitIdsState] = useState<string[] | null>(() => {
    if (activeVisitId && visits.some((v) => v.id === activeVisitId)) return [activeVisitId]
    return null
  })

  const selectedVisitIds: string[] =
    selectedVisitIdsState !== null
      ? selectedVisitIdsState.filter((id) => visitSummaries.some((vs) => vs.visit.id === id))
      : (() => {
          const unexported = visitSummaries.filter((vs) => !vs.rafidExported).slice(0, 10)
          if (unexported.length > 0) return unexported.map((vs) => vs.visit.id)
          return visitSummaries.slice(0, 1).map((vs) => vs.visit.id)
        })()

  const totalPendingPhotos = useMemo(
    () => allPhotos.filter((p) => !p.isExcluded && p.sortStatus === 'pending').length,
    [allPhotos],
  )

  const unexportedVisitsCount = useMemo(
    () => visitSummaries.filter((vs) => !vs.rafidExported).length,
    [visitSummaries],
  )

  const exportedVisitsCount = visitSummaries.length - unexportedVisitsCount

  const filteredVisitSummaries = useMemo(() => {
    if (visitFilter === 'new') return visitSummaries.filter((vs) => !vs.rafidExported)
    if (visitFilter === 'exported') return visitSummaries.filter((vs) => vs.rafidExported)
    return visitSummaries
  }, [visitSummaries, visitFilter])

  const livePlan = buildRafidBasketPlan({
    mosqueName,
    visitSummaries,
    selectedVisitIds,
    sharedMode,
    starredOnly,
    customLabelMap: labelMap,
  })

  function toggleVisitSelected(visitId: string) {
    setSelectedVisitIdsState((prev) => {
      const current = prev ?? selectedVisitIds
      return current.includes(visitId)
        ? current.filter((id) => id !== visitId)
        : [...current, visitId]
    })
  }

  function handleSelectAllUnexported() {
    const ids = visitSummaries.filter((vs) => !vs.rafidExported).map((vs) => vs.visit.id)
    setSelectedVisitIdsState(ids)
    onToast(
      ids.length > 0
        ? `تم تحديد ${formatNumber(ids.length)} زيارات غير مرفوعة لرافد.`
        : 'جميع الزيارات مرفوعة لرافد بالفعل.',
    )
  }

  function handleSelectLast10() {
    const ids = visitSummaries.slice(0, 10).map((vs) => vs.visit.id)
    setSelectedVisitIdsState(ids)
    onToast(`تم تحديد أحدث ${formatNumber(ids.length)} زيارات.`)
  }

  // Single photo sorting update (Focus Mode)
  async function handleUpdateSinglePhoto(
    photo: ResolvedPhotoItem,
    patch: {
      sections?: string[]
      primarySection?: string | null
      isStarred?: boolean
      isExcluded?: boolean
      sortStatus?: 'pending' | 'sorted'
    },
  ) {
    const computed = computeUpdatedPhotoSorting(
      {
        sections: photo.sections,
        primarySection: photo.primarySection,
        isStarred: photo.isStarred,
        isExcluded: photo.isExcluded,
        sortStatus: photo.sortStatus,
        internalStatus: photo.internalStatus,
      },
      patch,
    )

    setAttOverrides((prev) => ({
      ...prev,
      [photo.attachment.id]: {
        sections: computed.sections,
        primarySection: computed.primarySection,
        isStarred: computed.isStarred,
        isExcluded: computed.isExcluded,
        sortStatus: computed.sortStatus,
      },
    }))
    setStationError('')
    setSortingBusy(true)
    try {
      await api(
        `projects/${encodeURIComponent(project.id)}/attachments/${encodeURIComponent(photo.attachment.id)}/sorting`,
        'PATCH',
        {
          ...patch,
          sectionLabels: labelRecord,
        },
      )
    } catch (err) {
      setStationError(errorMessage(err))
    } finally {
      setSortingBusy(false)
    }
  }

  // Cumulative bulk sorting update (Grid Mode)
  async function handleBulkUpdatePhotos(
    photos: readonly ResolvedPhotoItem[],
    patch: {
      addSections?: string[]
      removeSections?: string[]
      isStarred?: boolean
      isExcluded?: boolean
    },
  ) {
    if (photos.length === 0) return

    setAttOverrides((prev) => {
      const next = { ...prev }
      for (const photo of photos) {
        const computed = computeUpdatedPhotoSorting(
          {
            sections: photo.sections,
            primarySection: photo.primarySection,
            isStarred: photo.isStarred,
            isExcluded: photo.isExcluded,
            sortStatus: photo.sortStatus,
            internalStatus: photo.internalStatus,
          },
          patch,
        )
        next[photo.attachment.id] = {
          sections: computed.sections,
          primarySection: computed.primarySection,
          isStarred: computed.isStarred,
          isExcluded: computed.isExcluded,
          sortStatus: computed.sortStatus,
        }
      }
      return next
    })

    setStationError('')
    setSortingBusy(true)
    try {
      await api(
        `projects/${encodeURIComponent(project.id)}/attachments/bulk-sorting`,
        'POST',
        {
          attachmentIds: photos.map((p) => p.attachment.id),
          ...patch,
          sectionLabels: labelRecord,
        },
      )
      onToast(`تم تحديث ${formatNumber(photos.length)} صور بنجاح ومزامنة سلة رافد.`)
    } catch (err) {
      setStationError(errorMessage(err))
    } finally {
      setSortingBusy(false)
    }
  }

  async function handleToggleInternalStatus(
    kind: 'visit' | 'attachment',
    id: string,
    nextStatus: 'open' | 'resolved',
  ) {
    setStationError('')
    setSortingBusy(true)
    if (kind === 'visit') {
      setVisitOverrides((prev) => ({
        ...prev,
        [id]: { ...(prev[id] ?? {}), internalStatus: nextStatus },
      }))
    }
    try {
      if (kind === 'visit') {
        await api(
          `projects/${encodeURIComponent(project.id)}/visits/${encodeURIComponent(id)}/internal-status`,
          'PATCH',
          { internalStatus: nextStatus },
        )
      } else {
        await api(
          `projects/${encodeURIComponent(project.id)}/attachments/${encodeURIComponent(id)}/sorting`,
          'PATCH',
          { internalStatus: nextStatus },
        )
      }
      onToast(nextStatus === 'resolved' ? 'تم تحويل الملاحظة إلى «تمت المعالجة».' : 'تمت إعادة فتح الملاحظة الداخلية.')
    } catch (err) {
      setStationError(errorMessage(err))
    } finally {
      setSortingBusy(false)
    }
  }

  async function handleCopySummary() {
    await copyTextToClipboard(livePlan.mergedSummaryText)
    onToast('تم نسخ ملخص رافد المدمج (بدون تكرار ودون الداخلي).')
  }

  async function downloadClientFallbackZip(planOverride = livePlan) {
    const entries: Utf8ZipEntry[] = []
    const encoder = new TextEncoder()
    entries.push({
      path: 'نصوص_تقارير_رافد.txt',
      data: encoder.encode(`\uFEFF${planOverride.mergedSummaryText}\r\n`),
    })
    const cache = new Map<string, Uint8Array>()
    for (const folder of planOverride.folders) {
      for (const item of folder.photos) {
        const id = item.photo.attachment.id
        let bytes = cache.get(id)
        if (!bytes) {
          const resp = await fetch(`/api/attachments/${encodeURIComponent(id)}/content`, {
            credentials: 'same-origin',
          })
          if (!resp.ok) continue
          bytes = new Uint8Array(await resp.arrayBuffer())
          cache.set(id, bytes)
        }
        entries.push({ path: `${folder.folderName}/${item.fileName}`, data: bytes })
      }
    }
    const zipBytes = buildUtf8ZipBytes(entries)
    const blob = new Blob([new Uint8Array(zipBytes)], { type: 'application/zip' })
    const safeMosque = sanitizeFolderOrFileSegment(mosqueName).slice(0, 30)
    triggerDownloadBlob(blob, `حزمة_رافد_${safeMosque}.zip`)
  }

  async function handleDownloadZip(onlySectionId?: string) {
    const targetVisitIds = onlySectionId
      ? visitSummaries.map((vs) => vs.visit.id)
      : selectedVisitIds
    if (targetVisitIds.length === 0 || busyAction !== '') return

    setBusyAction('zip')
    setStationError('')
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(project.id)}/rafid/export-zip`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          visitIds: targetVisitIds,
          sharedMode,
          starredOnly: onlySectionId ? false : starredOnly,
          ...(onlySectionId ? { onlySectionId } : {}),
          customLabels: labelRecord,
        }),
      })
      if (resp.ok) {
        const blob = await resp.blob()
        const safeMosque = sanitizeFolderOrFileSegment(mosqueName).slice(0, 30)
        triggerDownloadBlob(blob, `حزمة_رافد_${safeMosque}.zip`)
      } else {
        const fallbackPlan = onlySectionId
          ? buildRafidBasketPlan({
              mosqueName,
              visitSummaries,
              selectedVisitIds: targetVisitIds,
              sharedMode,
              onlySectionId,
              customLabelMap: labelMap,
            })
          : livePlan
        await downloadClientFallbackZip(fallbackPlan)
      }
      if (!onlySectionId) setPostExportPromptOpen(true)
      onToast('تم تنزيل حزمة رافد (ZIP) المنظّمة بنجاح.')
    } catch (err) {
      setStationError(errorMessage(err))
    } finally {
      setBusyAction('')
    }
  }

  async function handleDownloadPdf() {
    if (selectedVisitIds.length === 0 || busyAction !== '') return
    setBusyAction('pdf')
    setStationError('')
    try {
      const resp = await fetch(`/api/projects/${encodeURIComponent(project.id)}/rafid/export-pdf`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          visitIds: selectedVisitIds,
          sharedMode,
          starredOnly,
          customLabels: labelRecord,
        }),
      })
      if (!resp.ok) {
        throw new Error('تعذّر إنشاء تقرير PDF المصوّر الآن.')
      }
      const blob = await resp.blob()
      const safeMosque = sanitizeFolderOrFileSegment(mosqueName).slice(0, 30)
      triggerDownloadBlob(blob, `تقرير_رافد_المصوّر_${safeMosque}.pdf`)
      setPostExportPromptOpen(true)
      onToast('تم إنشاء وتنزيل تقرير PDF المصوّر (A4) بنجاح.')
    } catch (err) {
      setStationError(errorMessage(err))
    } finally {
      setBusyAction('')
    }
  }

  async function handleMarkVisitsRafidBulk(targetIds: readonly string[], nextExported: boolean) {
    if (targetIds.length === 0) return
    setBusyAction('mark')
    setStationError('')
    setVisitOverrides((prev) => {
      const next = { ...prev }
      for (const id of targetIds) {
        next[id] = { ...(next[id] ?? {}), rafidStatus: nextExported ? 'exported' : 'new' }
      }
      return next
    })
    try {
      await api(`projects/${encodeURIComponent(project.id)}/visits/rafid-bulk`, 'POST', {
        visitIds: targetIds,
        rafidStatus: nextExported ? 'uploaded' : 'pending',
      })
      setPostExportPromptOpen(false)
      onToast(
        nextExported
          ? `تم تعليم ${formatNumber(targetIds.length)} زيارات كـ «تم الرفع لرافد».`
          : 'تمت إعادة الزيارة إلى حالة «غير مرفوعة لرافد».',
      )
    } catch (err) {
      setStationError(errorMessage(err))
    } finally {
      setBusyAction('')
    }
  }

  const basketProps = {
    plan: livePlan,
    sharedMode,
    starredOnly,
    busyAction,
    postExportPromptOpen,
    onChangeSharedMode: setSharedMode,
    onChangeStarredOnly: setStarredOnly,
    onJumpToSortingDesk: () => {
      setMobileBasketOpen(false)
      setStationTab('sorting_desk')
    },
    onDownloadZip: () => void handleDownloadZip(),
    onDownloadPdf: () => void handleDownloadPdf(),
    onCopySummary: () => void handleCopySummary(),
    onMarkSelectedExported: () => void handleMarkVisitsRafidBulk(selectedVisitIds, true),
    onDismissPostExportPrompt: () => setPostExportPromptOpen(false),
  }

  return (
    <div className="rs-station" aria-label="محطة الفرز وتجهيز رافد">
      {/* Header Card (Reference Images 1-4) */}
      <header className="rs-card rs-header-card">
        <div className="rs-header-top">
          <div>
            <h1 className="rs-header-title">محطة الفرز وتجهيز رافد</h1>
            <p className="rs-header-sub">
              دور موظف التوثيق: فرز الصور المتعددة الأقسام وتصدير حزم رافد النظيفة
            </p>
          </div>
          <span className="rs-shield-pill">
            <IconShieldCheck size={16} />
            <span>دعم كامل للصور المشتركة في أكثر من قسم</span>
          </span>
        </div>

        {/* 3 Organized Station Tabs */}
        <div className="rs-tabs-row" role="tablist" aria-label="تبويبات محطة الفرز وتجهيز رافد">
          <button
            type="button"
            role="tab"
            aria-selected={stationTab === 'visits_basket'}
            className={`rs-tab-btn${stationTab === 'visits_basket' ? ' is-active' : ''}`}
            onClick={() => setStationTab('visits_basket')}
          >
            <IconPackage size={16} />
            <span>حزمة التصدير لرافد (سجل الزيارات)</span>
            <span className="rs-tab-count">{formatNumber(unexportedVisitsCount)}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={stationTab === 'sorting_desk'}
            className={`rs-tab-btn${stationTab === 'sorting_desk' ? ' is-active' : ''}`}
            onClick={() => setStationTab('sorting_desk')}
          >
            <IconSliders size={16} />
            <span>طاولة الفرز السريع</span>
            {totalPendingPhotos > 0 && (
              <span className="rs-tab-count is-amber">{formatNumber(totalPendingPhotos)}</span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={stationTab === 'archive_internal'}
            className={`rs-tab-btn${stationTab === 'archive_internal' ? ' is-active' : ''}`}
            onClick={() => setStationTab('archive_internal')}
          >
            <IconLayers size={16} />
            <span>أرشيف البنود والمتابعة الداخلية</span>
            <span className="rs-tab-count">{formatNumber(allPhotos.length)}</span>
          </button>
        </div>

        {stationError && (
          <p className="rs-error-banner" role="alert">
            {stationError}
          </p>
        )}
      </header>

      {/* ====================================================================
          TAB 1: VISITS LOG & LIVE RAFID BASKET (Desktop 2-col + Mobile Sheet)
         ==================================================================== */}
      {stationTab === 'visits_basket' && (
        <div className="rs-office-grid">
          {/* Right Column: Visits List & Quick Selection */}
          <section className="rs-visits-col" aria-label="سجل زيارات المشروع">
            <div className="rs-card rs-visits-controls">
              <div className="rs-visits-controls-top">
                <h2>سجل زيارات المشروع ({formatNumber(visitSummaries.length)} زيارات)</h2>
                <div className="rs-filter-row" role="group" aria-label="تصفية سجل الزيارات">
                  {(
                    [
                      ['all', `الكل (${formatNumber(visitSummaries.length)})`],
                      ['new', `غير مرفوعة لرافد (${formatNumber(unexportedVisitsCount)})`],
                      ['exported', `مرفوعة لرافد (${formatNumber(exportedVisitsCount)})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`rs-pill-filter${visitFilter === key ? ' is-active' : ''}`}
                      aria-pressed={visitFilter === key}
                      onClick={() => setVisitFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rs-smart-select-row">
                <button
                  type="button"
                  className="rs-smart-select-btn"
                  onClick={handleSelectAllUnexported}
                >
                  <IconCheckCircle size={17} />
                  <span>تحديد غير المرفوع لرافد ({formatNumber(unexportedVisitsCount)})</span>
                </button>
                {visitSummaries.length > 1 && (
                  <button
                    type="button"
                    className="rs-btn rs-btn--outline rs-btn--sm"
                    onClick={handleSelectLast10}
                  >
                    آخر {formatNumber(Math.min(10, visitSummaries.length))} زيارات
                  </button>
                )}
              </div>
            </div>

            {filteredVisitSummaries.length === 0 ? (
              <div className="rs-card rs-empty-box">
                <h3>لا توجد زيارات مطابقة للتصفية الحالية</h3>
                <p>سجّل زيارة ميدانية جديدة أو غيّر حالة التصفية أعلاه.</p>
                {canCreateNewVisit && (
                  <button
                    type="button"
                    className="rs-btn rs-btn--primary rs-btn--sm"
                    onClick={onStartNewVisit}
                  >
                    تسجيل زيارة ميدانية جديدة
                  </button>
                )}
              </div>
            ) : (
              <div className="rs-visit-cards-list">
                {filteredVisitSummaries.map((vs) => {
                  const isSelected = selectedVisitIds.includes(vs.visit.id)
                  const needsSort = vs.pendingCount > 0
                  const thumbPhotos = vs.photos.filter((p) => !p.isExcluded).slice(0, 4)

                  return (
                    <article
                      key={vs.visit.id}
                      className={`rs-card rs-visit-card${isSelected ? ' is-selected' : ''}`}
                    >
                      <div className="rs-visit-card-top">
                        <div className="rs-visit-card-main">
                          <button
                            type="button"
                            className={`rs-visit-check${isSelected ? ' is-checked' : ''}`}
                            aria-label={isSelected ? 'إلغاء تحديد الزيارة' : 'تحديد الزيارة لسلة رافد'}
                            aria-pressed={isSelected}
                            onClick={() => toggleVisitSelected(vs.visit.id)}
                          >
                            {isSelected && <IconCheck size={14} />}
                          </button>

                          <div className="rs-visit-title-block">
                            <h3>{formatArabicVisitDate(vs.visit.occurredAt)}</h3>
                            <p className="rs-visit-meta-line">
                              <span>{vs.visitReason}</span>
                              <span>•</span>
                              <span>المشرف: {vs.visit.createdByName}</span>
                            </p>
                          </div>
                        </div>

                        <div className="rs-visit-card-status-col">
                          {vs.rafidExported ? (
                            <button
                              type="button"
                              className="rs-visit-status-pill is-exported"
                              title="اضغط لإعادة الزيارة إلى غير مرفوعة"
                              disabled={busyAction === 'mark'}
                              onClick={() => void handleMarkVisitsRafidBulk([vs.visit.id], false)}
                            >
                              <IconCheck size={13} />
                              <span>تم الرفع لرافد</span>
                            </button>
                          ) : needsSort ? (
                            <button
                              type="button"
                              className="rs-visit-status-pill is-needs-sort"
                              onClick={() => {
                                const firstPending = vs.photos.find((p) => p.sortStatus === 'pending')
                                if (firstPending) setFocusPhotoId(firstPending.attachment.id)
                                setStationTab('sorting_desk')
                              }}
                            >
                              تحتاج فرز
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="rs-visit-status-pill is-ready"
                              disabled={busyAction === 'mark'}
                              onClick={() => void handleMarkVisitsRafidBulk([vs.visit.id], true)}
                            >
                              جاهزة لرافد
                            </button>
                          )}

                          {vs.visit.canEdit && (
                            <button
                              type="button"
                              className="rs-icon-ghost-btn"
                              aria-label="حذف الزيارة"
                              title="نقل الزيارة لسلة المحذوفات"
                              onClick={() => onRequestDeleteVisit(vs.visit)}
                            >
                              <IconTrash size={15} />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Photo Thumbnails Strip */}
                      {thumbPhotos.length > 0 && (
                        <div className="rs-visit-thumbs-row">
                          {thumbPhotos.map((p) => (
                            <button
                              key={p.attachment.id}
                              type="button"
                              className="rs-visit-mini-thumb"
                              onClick={() =>
                                onPreviewImage({
                                  url: `/api/attachments/${encodeURIComponent(p.attachment.id)}/content`,
                                  title: `${vs.visitDateYmd} — ${vs.visitReason}`,
                                  badge: p.zoom ?? '1x',
                                })
                              }
                            >
                              <img
                                src={`/api/attachments/${encodeURIComponent(p.attachment.id)}/content`}
                                alt="مصغرة زيارة"
                                loading="lazy"
                              />
                            </button>
                          ))}
                          {vs.photos.length > 4 && (
                            <span className="rs-visit-more-thumbs">
                              +{formatNumber(vs.photos.length - 4)}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Section Chips */}
                      {vs.sectionLabels.length > 0 && (
                        <div className="rs-visit-sec-chips">
                          {vs.sectionLabels.map((s) => (
                            <span key={s.id} className="rs-sec-chip">
                              {s.label} ({formatNumber(s.count)})
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Counters Row matching Reference Images 2-3 */}
                      <div className="rs-visit-counters-row">
                        <span className={`rs-counter-pill${vs.pendingCount > 0 ? ' is-amber' : ''}`}>
                          بانتظار الفرز: {formatNumber(vs.pendingCount)}
                        </span>
                        <span className="rs-counter-pill is-mint">
                          جاهزة لرافد: {formatNumber(vs.readyForRafidCount)}
                        </span>
                        <span className="rs-counter-pill is-blush">
                          داخلي: {formatNumber(vs.internalCount)}
                        </span>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>

          {/* Left Sticky Column (Desktop Live Rafid Basket) */}
          <aside className="rs-basket-col-desktop">
            <div className="rs-card rs-basket-sticky-card">
              <RafidBasketPanel {...basketProps} />
            </div>
          </aside>

          {/* Mobile Floating Bottom Bar (Reference Image 3) */}
          <div className="rs-mobile-floating-bar">
            <div className="rs-mobile-bar-text">
              <strong>
                تم تحديد {formatNumber(livePlan.selectedVisitIds.length)} زيارات •{' '}
                {formatNumber(livePlan.totalExportFiles)} ملف بالحزمة
              </strong>
              <span>
                {livePlan.pendingUnsortedCount > 0
                  ? `تنبيه: ${formatNumber(livePlan.pendingUnsortedCount)} صور بانتظار الفرز`
                  : 'الحزمة جاهزة للتصدير دون صور داخلية'}
              </span>
            </div>
            <button
              type="button"
              className="rs-mobile-basket-btn"
              onClick={() => setMobileBasketOpen(true)}
            >
              سلة رافد
            </button>
          </div>

          {/* Mobile Bottom Sheet containing Live Rafid Basket */}
          {mobileBasketOpen && (
            <div
              className="iv-sheet-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label="سلة رافد الحية"
              onClick={() => setMobileBasketOpen(false)}
            >
              <div className="iv-sheet rs-mobile-basket-sheet" onClick={(e) => e.stopPropagation()}>
                <div className="iv-sheet-handle" aria-hidden="true" />
                <div className="rs-sheet-close-row">
                  <button
                    type="button"
                    className="iv-sheet-close"
                    aria-label="إغلاق سلة رافد"
                    onClick={() => setMobileBasketOpen(false)}
                  >
                    <IconClose size={18} />
                  </button>
                </div>
                <RafidBasketPanel {...basketProps} />
              </div>
            </div>
          )}
        </div>
      )}

      {/* ====================================================================
          TAB 2: FAST SORTING DESK (Focus Mode + Keyboard Shortcuts + Grid Mode)
         ==================================================================== */}
      {stationTab === 'sorting_desk' && (
        <RafidSortingDesk
          allPhotos={allPhotos}
          sectionOptions={sectionOptions}
          labelMap={labelMap}
          initialFocusPhotoId={focusPhotoId}
          busy={sortingBusy}
          onUpdatePhoto={handleUpdateSinglePhoto}
          onBulkUpdatePhotos={handleBulkUpdatePhotos}
          onPreviewPhoto={(photo) =>
            onPreviewImage({
              url: `/api/attachments/${encodeURIComponent(photo.attachment.id)}/content`,
              title: `${photo.visitDateYmd} — ${photo.visitReason}`,
              badge: photo.zoom ?? '1x',
            })
          }
        />
      )}

      {/* ====================================================================
          TAB 3: SECTION ARCHIVE & OPEN INTERNAL FOLLOW-UP
         ==================================================================== */}
      {stationTab === 'archive_internal' && (
        <RafidArchiveAndInternal
          mosqueName={mosqueName}
          visitSummaries={visitSummaries}
          allPhotos={allPhotos}
          sectionOptions={sectionOptions}
          labelMap={labelMap}
          busy={sortingBusy || busyAction !== ''}
          onEditPhotoSections={(photoId) => {
            setFocusPhotoId(photoId)
            setStationTab('sorting_desk')
          }}
          onExportSectionZip={(secId) => void handleDownloadZip(secId)}
          onToggleInternalStatus={handleToggleInternalStatus}
          onPreviewPhoto={(photo) =>
            onPreviewImage({
              url: `/api/attachments/${encodeURIComponent(photo.attachment.id)}/content`,
              title: `${photo.visitDateYmd} — ${photo.visitReason}`,
              badge: photo.zoom ?? '1x',
            })
          }
          onNotice={onToast}
        />
      )}
    </div>
  )
}
