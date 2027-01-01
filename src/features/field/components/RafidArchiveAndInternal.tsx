// Tab 3: Section Archive & Internal Follow-Up ("أرشيف البنود والمتابعة الداخلية"), 0 emojis.
import { useMemo, useState } from 'react'
import {
  buildContractorWhatsappMessage,
  resolveSectionLabel,
  type ResolvedPhotoItem,
  type VisitSortingSummary,
} from '../../../../shared/rafidSorting'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { copyTextToClipboard } from '../../../shared/lib/whatsappSummary'
import {
  IconCheck,
  IconCheckCircle,
  IconCompare,
  IconDownload,
  IconEdit,
  IconLock,
  IconMessage,
} from './RafidStationIcons'
import type { SortSectionOption } from './RafidSortingDesk'

export interface RafidArchiveAndInternalProps {
  mosqueName: string
  visitSummaries: readonly VisitSortingSummary[]
  allPhotos: readonly ResolvedPhotoItem[]
  sectionOptions: readonly SortSectionOption[]
  labelMap: ReadonlyMap<string, string>
  busy: boolean
  onEditPhotoSections: (photoId: string) => void
  onExportSectionZip: (sectionId: string) => void
  onToggleInternalStatus: (
    kind: 'visit' | 'attachment',
    id: string,
    nextStatus: 'open' | 'resolved',
  ) => Promise<void> | void
  onPreviewPhoto: (photo: ResolvedPhotoItem) => void
  onNotice: (msg: string) => void
}

interface InternalFollowUpEntry {
  key: string
  kind: 'visit' | 'attachment'
  id: string
  dateYmd: string
  supervisorName: string
  note: string
  photos: ResolvedPhotoItem[]
  status: 'open' | 'resolved'
  canEdit: boolean
}

export function RafidArchiveAndInternal({
  mosqueName,
  visitSummaries,
  allPhotos,
  sectionOptions,
  labelMap,
  busy,
  onEditPhotoSections,
  onExportSectionZip,
  onToggleInternalStatus,
  onPreviewPhoto,
  onNotice,
}: RafidArchiveAndInternalProps) {
  // Section Archive state
  const sectionCounts = useMemo(() => {
    const map = new Map<string, number>()
    for (const p of allPhotos) {
      if (p.isExcluded || p.isInternal) continue
      for (const sid of p.sections) {
        map.set(sid, (map.get(sid) ?? 0) + 1)
      }
    }
    return map
  }, [allPhotos])

  const defaultSectionId = useMemo(() => {
    const populated = sectionOptions.find((o) => (sectionCounts.get(o.id) ?? 0) > 0)
    return populated?.id ?? sectionOptions[0]?.id ?? 'plastering'
  }, [sectionOptions, sectionCounts])

  const [activeSectionId, setActiveSectionId] = useState<string>(defaultSectionId)
  const effectiveSectionId = sectionOptions.some((o) => o.id === activeSectionId)
    ? activeSectionId
    : defaultSectionId

  const sectionPhotos = useMemo(() => {
    return allPhotos
      .filter((p) => !p.isExcluded && !p.isInternal && p.sections.includes(effectiveSectionId))
      .sort((a, b) => a.visit.occurredAt.localeCompare(b.visit.occurredAt))
  }, [allPhotos, effectiveSectionId])

  const [compareOpen, setCompareOpen] = useState(false)
  const [beforeId, setBeforeId] = useState('')
  const [afterId, setAfterId] = useState('')

  const beforePhoto =
    sectionPhotos.find((p) => p.attachment.id === beforeId) ?? sectionPhotos[0] ?? null
  const afterPhoto =
    sectionPhotos.find((p) => p.attachment.id === afterId) ??
    (sectionPhotos.length > 1 ? sectionPhotos[sectionPhotos.length - 1] : null)

  // Internal Notes & Photos state
  const [internalFilter, setInternalFilter] = useState<'open' | 'resolved' | 'all'>('open')
  const [selectedInternalKeys, setSelectedInternalKeys] = useState<string[]>([])

  const internalEntries = useMemo<InternalFollowUpEntry[]>(() => {
    const out: InternalFollowUpEntry[] = []
    for (const vs of visitSummaries) {
      const internalPhotos = vs.photos.filter((p) => p.isInternal)
      const noteText = [vs.internalNote, vs.internalFollowUpNote].filter(Boolean).join(' — ')
      if (!noteText && internalPhotos.length === 0) continue

      out.push({
        key: `visit:${vs.visit.id}`,
        kind: 'visit',
        id: vs.visit.id,
        dateYmd: vs.visitDateYmd,
        supervisorName: vs.visit.createdByName,
        note: noteText || 'ملاحظة داخلية مصوّرة للمتابعة',
        photos: internalPhotos,
        status: vs.internalStatus,
        canEdit: vs.visit.canEdit,
      })
    }
    return out
  }, [visitSummaries])

  const filteredInternal = useMemo(() => {
    if (internalFilter === 'all') return internalEntries
    return internalEntries.filter((e) => e.status === internalFilter)
  }, [internalEntries, internalFilter])

  const openInternalCount = internalEntries.filter((e) => e.status === 'open').length
  const resolvedInternalCount = internalEntries.filter((e) => e.status === 'resolved').length

  function toggleInternalKey(key: string) {
    setSelectedInternalKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    )
  }

  async function handleCopyContractorWhatsapp() {
    const chosen =
      selectedInternalKeys.length > 0
        ? internalEntries.filter((e) => selectedInternalKeys.includes(e.key))
        : filteredInternal
    if (chosen.length === 0) {
      onNotice('لا توجد ملاحظات داخلية محددة لتجهيز الرسالة.')
      return
    }
    const msg = buildContractorWhatsappMessage({
      mosqueName,
      items: chosen.map((c) => ({
        dateYmd: c.dateYmd,
        note: c.note,
        photoCount: c.photos.length,
      })),
    })
    await copyTextToClipboard(msg)
    onNotice(`تم نسخ رسالة واتساب للمقاول (${formatNumber(chosen.length)} ملاحظات).`)
  }

  const activeSectionLabel = resolveSectionLabel(effectiveSectionId, labelMap)

  return (
    <div className="rs-archive-wrap">
      {/* ====================================================================
          PART A: SECTION ARCHIVE ("حسب البند — الأرشيف")
         ==================================================================== */}
      <section className="rs-card rs-archive-section" aria-label="أرشيف الصور حسب البند">
        <div className="rs-archive-head">
          <div>
            <h2>حسب البند (الأرشيف الزمني)</h2>
            <p className="rs-muted-sub">
              استعرض جميع صور أي بند مرتبة زمنيًا عبر كل الزيارات مع مقارنة قبل وبعد وتصدير البند منفردًا.
            </p>
          </div>
          <div className="rs-archive-head-actions">
            <button
              type="button"
              className={`rs-btn rs-btn--sm ${compareOpen ? 'rs-btn--primary' : 'rs-btn--mint'}`}
              disabled={sectionPhotos.length < 2}
              onClick={() => setCompareOpen((v) => !v)}
            >
              <IconCompare size={15} />
              <span>{compareOpen ? 'إغلاق المقارنة' : 'مقارنة قبل وبعد'}</span>
            </button>
            <button
              type="button"
              className="rs-btn rs-btn--outline rs-btn--sm"
              disabled={sectionPhotos.length === 0 || busy}
              onClick={() => onExportSectionZip(effectiveSectionId)}
            >
              <IconDownload size={15} />
              <span>تصدير صور {activeSectionLabel}</span>
            </button>
          </div>
        </div>

        {/* Section Picker Pills */}
        <div className="rs-filter-row" role="tablist" aria-label="اختيار البند">
          {sectionOptions.map((opt) => {
            const count = sectionCounts.get(opt.id) ?? 0
            const active = opt.id === effectiveSectionId
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`rs-pill-filter${active ? ' is-active' : ''}`}
                onClick={() => {
                  setActiveSectionId(opt.id)
                  setCompareOpen(false)
                }}
              >
                {opt.label} ({formatNumber(count)})
              </button>
            )
          })}
        </div>

        {/* Before / After Quick Comparator */}
        {compareOpen && beforePhoto && afterPhoto && (
          <div className="rs-compare-box" aria-label="مقارنة قبل وبعد">
            <div className="rs-compare-col">
              <div className="rs-compare-head">
                <strong>قبل</strong>
                <select
                  aria-label="اختيار صورة قبل"
                  value={beforePhoto.attachment.id}
                  onChange={(e) => setBeforeId(e.target.value)}
                >
                  {sectionPhotos.map((p, idx) => (
                    <option key={p.attachment.id} value={p.attachment.id}>
                      {p.visitDateYmd} — لقطة {idx + 1}
                    </option>
                  ))}
                </select>
              </div>
              <div className="rs-compare-img-wrap">
                <img
                  src={`/api/attachments/${encodeURIComponent(beforePhoto.attachment.id)}/content`}
                  alt="صورة قبل"
                />
                <span className="rs-grid-date" dir="ltr">
                  {beforePhoto.visitDateYmd}
                </span>
              </div>
            </div>

            <div className="rs-compare-col">
              <div className="rs-compare-head">
                <strong>بعد</strong>
                <select
                  aria-label="اختيار صورة بعد"
                  value={afterPhoto.attachment.id}
                  onChange={(e) => setAfterId(e.target.value)}
                >
                  {sectionPhotos.map((p, idx) => (
                    <option key={p.attachment.id} value={p.attachment.id}>
                      {p.visitDateYmd} — لقطة {idx + 1}
                    </option>
                  ))}
                </select>
              </div>
              <div className="rs-compare-img-wrap">
                <img
                  src={`/api/attachments/${encodeURIComponent(afterPhoto.attachment.id)}/content`}
                  alt="صورة بعد"
                />
                <span className="rs-grid-date" dir="ltr">
                  {afterPhoto.visitDateYmd}
                </span>
              </div>
            </div>
          </div>
        )}

        {/* Chronological Photo Cards (Reference Image 4 style) */}
        {sectionPhotos.length === 0 ? (
          <div className="rs-empty-box">
            <p>لا توجد صور مصنّفة في بند «{activeSectionLabel}» بعد.</p>
          </div>
        ) : (
          <div className="rs-archive-grid">
            {sectionPhotos.map((photo) => {
              const captionText =
                photo.voiceNote ||
                photo.visit.notes.split('\n').find((l) => l.includes(activeSectionLabel))?.replace(/^[•\s]+/, '') ||
                `${activeSectionLabel} — ${photo.visitReason}`

              return (
                <article key={photo.attachment.id} className="rs-archive-card">
                  <div className="rs-archive-img-wrap">
                    <button
                      type="button"
                      className="rs-grid-img-btn"
                      onClick={() => onPreviewPhoto(photo)}
                    >
                      <img
                        src={`/api/attachments/${encodeURIComponent(photo.attachment.id)}/content`}
                        alt={captionText}
                        loading="lazy"
                      />
                    </button>
                    <span className="rs-archive-date-badge" dir="ltr">
                      {photo.visitDateYmd}
                    </span>
                    {photo.zoom && <span className="rs-archive-zoom-badge">{photo.zoom}</span>}
                  </div>
                  <div className="rs-archive-card-body">
                    <p className="rs-archive-caption">{captionText}</p>
                    <div className="rs-archive-card-foot">
                      <span className="rs-archive-sup">المشرف: {photo.visit.createdByName}</span>
                      <button
                        type="button"
                        className="rs-edit-sec-btn"
                        onClick={() => onEditPhotoSections(photo.attachment.id)}
                      >
                        <IconEdit size={14} />
                        <span>تعديل الأقسام</span>
                      </button>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      {/* ====================================================================
          PART B: OPEN INTERNAL NOTES ("الملاحظات الداخلية المفتوحة")
         ==================================================================== */}
      <section className="rs-card rs-internal-section" aria-label="الملاحظات الداخلية المفتوحة">
        <div className="rs-archive-head">
          <div>
            <div className="rs-internal-title-line">
              <IconLock size={17} />
              <h2>الملاحظات الداخلية للمتابعة</h2>
            </div>
            <p className="rs-muted-sub">
              مستبعدة تلقائيًا من رافد 100% — مخصصة للمتابعة الداخلية وتوجيه المقاول.
            </p>
          </div>
          <button
            type="button"
            className="rs-btn rs-btn--primary rs-btn--sm"
            disabled={filteredInternal.length === 0}
            onClick={() => void handleCopyContractorWhatsapp()}
          >
            <IconMessage size={15} />
            <span>
              تجهيز رسالة واتساب للمقاول
              {selectedInternalKeys.length > 0 ? ` (${formatNumber(selectedInternalKeys.length)})` : ''}
            </span>
          </button>
        </div>

        <div className="rs-filter-row" role="group" aria-label="تصفية الملاحظات الداخلية">
          {(
            [
              ['open', `مفتوحة (${formatNumber(openInternalCount)})`],
              ['resolved', `تمت المعالجة (${formatNumber(resolvedInternalCount)})`],
              ['all', `الكل (${formatNumber(internalEntries.length)})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`rs-pill-filter${internalFilter === key ? ' is-active' : ''}`}
              aria-pressed={internalFilter === key}
              onClick={() => setInternalFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {filteredInternal.length === 0 ? (
          <div className="rs-empty-box">
            <IconCheckCircle size={26} />
            <p>
              {internalFilter === 'open'
                ? 'لا توجد ملاحظات داخلية مفتوحة حاليًا.'
                : 'لا توجد ملاحظات داخلية ضمن هذا الفلتر.'}
            </p>
          </div>
        ) : (
          <div className="rs-internal-list">
            {filteredInternal.map((entry) => {
              const checked = selectedInternalKeys.includes(entry.key)
              const isResolved = entry.status === 'resolved'
              return (
                <article
                  key={entry.key}
                  className={`rs-internal-item${isResolved ? ' is-resolved' : ''}`}
                >
                  <div className="rs-internal-item-top">
                    <label className="rs-internal-check-label">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleInternalKey(entry.key)}
                      />
                      <span dir="ltr" className="rs-internal-date">
                        {entry.dateYmd}
                      </span>
                      <span className="rs-internal-sup">• {entry.supervisorName}</span>
                    </label>

                    <div className="rs-internal-item-actions">
                      <span className={`rs-internal-status-pill${isResolved ? ' is-done' : ''}`}>
                        {isResolved ? 'تمت المعالجة' : 'مفتوحة'}
                      </span>
                      {entry.canEdit && (
                        <button
                          type="button"
                          className="rs-btn rs-btn--mint rs-btn--sm"
                          disabled={busy}
                          onClick={() =>
                            void onToggleInternalStatus(
                              entry.kind,
                              entry.id,
                              isResolved ? 'open' : 'resolved',
                            )
                          }
                        >
                          <IconCheck size={14} />
                          <span>{isResolved ? 'إعادة فتح' : 'تمت المعالجة'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="rs-internal-note-body">{entry.note}</p>

                  {entry.photos.length > 0 && (
                    <div className="rs-internal-thumbs">
                      {entry.photos.map((p) => (
                        <button
                          key={p.attachment.id}
                          type="button"
                          className="rs-internal-thumb-btn"
                          onClick={() => onPreviewPhoto(p)}
                        >
                          <img
                            src={`/api/attachments/${encodeURIComponent(p.attachment.id)}/content`}
                            alt="صورة ملاحظة داخلية"
                            loading="lazy"
                          />
                        </button>
                      ))}
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
