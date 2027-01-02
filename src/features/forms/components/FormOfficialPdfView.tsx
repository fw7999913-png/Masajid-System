import { signerRoleLabels, type FormSignatureRecord } from '../../../../shared/signatures'
import type {
  V17BatchRecord,
  V17FormItem,
  V17FormPayload,
  V17FormTemplate,
  V17ItemData,
  V17PdfReportMode,
  V17PhotoDensity,
} from '../../../../shared/forms'
import type { ProjectRecord } from '../../../../shared/projects'
import { Icon } from '../../../shared/components/Icon'
import { formatNumber } from '../../../shared/lib/formatNumber'
import {
  computeBatchProgress,
  formatSlashDate,
  formatWeightPercent,
  getMultiDaySummary,
  normalizePhotoDensity,
  resolveSubfieldColumns,
  resolveSubfieldEntryRowCount,
  type IndexedPdfPhoto,
} from '../domain/v17FormState'

const PHOTO_DENSITY_LABELS: Record<V17PhotoDensity, string> = {
  4: 'نسق 4 صور/صفحة (2×2)',
  8: 'نسق 8 صور/صفحة (2×4)',
  12: 'نسق 12 صورة/صفحة (3×4)',
}

const F22_MATRIX_TITLES: Record<number, string> = {
  1: 'أولًا: المسجد والواجهات — أعمال التأسيس والطرطشة والوزن',
  2: 'ثانيًا: المسجد والواجهات — أعمال اللياسة والمعالجة',
  3: 'ثالثًا: سكن الإمام والمؤذن والمرافق — أعمال التأسيس والطرطشة والوزن',
  4: 'رابعًا: سكن الإمام والمؤذن والمرافق — أعمال اللياسة والمعالجة',
}

function chunkArray<T>(items: readonly T[], size: number): T[][] {
  if (size <= 0 || items.length === 0) return []
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

function PdfSubfieldsTable({
  item,
  data,
  blankMode,
}: {
  item: V17FormItem
  data: V17ItemData | undefined
  blankMode: boolean
}) {
  const cols = resolveSubfieldColumns(item, blankMode ? undefined : data)
  if (cols.length === 0) return null
  const values = data?.subfields ?? {}
  const denseClass = cols.length > 5 ? ' pdf-subtable--dense' : ''

  if (item.subRows && item.subRows.length > 0) {
    return (
      <table className={`pdf-subtable${denseClass}`}>
        <thead>
          <tr>
            <th className="pdf-subtable-rowhead">العنصر</th>
            {cols.map((col, ci) => (
              <th key={ci}>{col}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {item.subRows.map((rowLabel, ri) => (
            <tr key={ri}>
              <td className="pdf-subtable-rowhead">{rowLabel}</td>
              {cols.map((_, ci) => {
                const val = blankMode ? '' : (values[`r${ri}_c${ci}`]?.trim() ?? '')
                return <td key={ci}>{val || (blankMode ? '\u00A0' : '—')}</td>
              })}
            </tr>
          ))}
        </tbody>
      </table>
    )
  }

  if (item.entryRows && item.entryRows > 0) {
    const rowCount = blankMode ? item.entryRows : resolveSubfieldEntryRowCount(item, data)
    return (
      <table className={`pdf-subtable${denseClass}`}>
        <thead>
          <tr>
            {cols.map((col, ci) => (
              <th key={ci}>{col}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rowCount }, (_, ri) => (
            <tr key={ri}>
              {cols.map((_, ci) => {
                const raw = values[`r${ri}_c${ci}`]?.trim() ?? ''
                const display = blankMode
                  ? ci === 0
                    ? String(ri + 1)
                    : '\u00A0'
                  : raw || (ci === 0 ? String(ri + 1) : '—')
                return <td key={ci}>{display}</td>
              })}
            </tr>
          ))}
        </tbody>
      </table>
    )
  }

  return (
    <table className={`pdf-subtable${denseClass}`}>
      <thead>
        <tr>
          {cols.map((col, ci) => (
            <th key={ci}>{col}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        <tr>
          {cols.map((_, ci) => {
            const val = blankMode ? '' : (values[`r0_c${ci}`]?.trim() ?? '')
            return <td key={ci}>{val || (blankMode ? '\u00A0' : '—')}</td>
          })}
        </tr>
      </tbody>
    </table>
  )
}

export function FormOfficialPdfView({
  project,
  submissionId,
  signatures = [],
  form,
  v17,
  activeBatch,
  batches,
  reportMode = 'active_batch',
  isMultiBatchMode,
  stageStartDate,
  stageEndDate,
  generalNotes,
  allPhotos,
  byItemNumber,
  photoDensity,
  blankMode,
}: {
  project: ProjectRecord
  submissionId?: string | null
  signatures?: readonly FormSignatureRecord[]
  form: V17FormTemplate
  v17: V17FormPayload
  activeBatch: V17BatchRecord
  batches?: readonly V17BatchRecord[]
  reportMode?: V17PdfReportMode
  isMultiBatchMode: boolean
  stageStartDate: string
  stageEndDate: string
  generalNotes: string
  allPhotos: readonly IndexedPdfPhoto[]
  byItemNumber: ReadonlyMap<number, IndexedPdfPhoto[]>
  photoDensity: V17PhotoDensity | 16
  blankMode: boolean
}) {
  const isConsolidated = reportMode === 'final_consolidated'
  const allBatches = batches && batches.length > 0 ? batches : [activeBatch]
  const batchById = new Map(allBatches.map((b) => [b.id, b]))
  const photoCountByBatchId = new Map<string, number>()
  for (const p of allPhotos) {
    photoCountByBatchId.set(p.batchId, (photoCountByBatchId.get(p.batchId) ?? 0) + 1)
  }
  const effectiveDensity = normalizePhotoDensity(photoDensity)
  const progress = computeBatchProgress(form, activeBatch)
  const photoPages = blankMode ? [] : chunkArray(allPhotos, effectiveDensity)
  const totalPagesEstimate = 1 + photoPages.length
  const projectCode = v17.projectCode?.trim() || `MSJ-${project.id.slice(0, 6).toUpperCase()}`
  const supervisorDisplay =
    activeBatch.supervisorName?.trim() ||
    v17.supervisorName?.trim() ||
    project.supervisors[0]?.name ||
    ''
  const managerDisplay = v17.managerName?.trim() || ''
  const batchDate = activeBatch.date || v17.visitDate || ''
  const batchItems = activeBatch.items ?? v17.items ?? {}
  const batchMatrices = activeBatch.matrices ?? v17.matrices ?? {}
  const batchFixedNotes = activeBatch.fixedNotesChecked ?? v17.fixedNotesChecked ?? []

  return (
    <div className="pdf-workspace" dir="rtl">
      {/* Main Official A4 Document Sheet */}
      <article className="pdf-sheet pdf-sheet--main" aria-label={`معاينة PDF الرسمية — ${form.code}`}>
        {/* Emerald Official Header Banner */}
        <header className="pdf-banner">
          <div className="pdf-banner-right">
            <span className="pdf-banner-icon" aria-hidden="true">
              <Icon name="mosque" />
            </span>
            <div className="pdf-banner-titles">
              <p className="pdf-banner-org">جمعية عمارة بيوت الله — إدارة المشاريع الهندسية</p>
              <div className="pdf-banner-form-row">
                <span className="pdf-banner-code" dir="ltr">{form.code}</span>
                <h2 className="pdf-banner-title">{form.title}</h2>
              </div>
              {isConsolidated ? (
                <p className="pdf-banner-batch">
                  التقرير النهائي الموحّد — إجمالي {formatNumber(allBatches.length)}{' '}
                  {allBatches.length === 1 ? 'دفعة' : 'دفعات'}
                </p>
              ) : (
                isMultiBatchMode && (
                  <p className="pdf-banner-batch">
                    {activeBatch.name}
                    {activeBatch.description ? ` (${activeBatch.description})` : ''}
                  </p>
                )
              )}
            </div>
          </div>
          <div className="pdf-banner-left">
            <span className="pdf-banner-weight">الوزن: {formatWeightPercent(form.weight)}</span>
            <span className="pdf-banner-page">
              {blankMode ? 'نسخة فارغة للطباعة' : `صفحة 1 من ${formatNumber(totalPagesEstimate)}`}
            </span>
          </div>
        </header>

        {/* Project & Active Batch Metadata Grid */}
        <section className="pdf-meta-grid" aria-label="بيانات المشروع والدفعة">
          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">اسم المسجد</span>
            <strong className="pdf-meta-value">
              {project.mosqueName || project.name}
              {project.area ? ` — ${project.area}` : ''}
            </strong>
          </div>
          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">رقم المشروع</span>
            <strong className="pdf-meta-value">
              <span className="pdf-ltr-token" dir="ltr">{projectCode}</span>
            </strong>
          </div>
          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">
              {isConsolidated
                ? 'نطاق التقرير'
                : isMultiBatchMode
                  ? 'الدفعة / الصبّة'
                  : form.hasStageNumberField
                    ? 'المرحلة رقم'
                    : 'المرحلة الإنشائية'}
            </span>
            <strong className="pdf-meta-value">
              {isConsolidated
                ? `تقرير نهائي موحّد (${formatNumber(allBatches.length)} ${allBatches.length === 1 ? 'دفعة' : 'دفعات'})`
                : isMultiBatchMode
                  ? blankMode
                    ? <span className="pdf-blank-line" aria-hidden="true" />
                    : (
                        <>
                          {activeBatch.name}
                          {activeBatch.description?.trim() ? (
                            <span className="pdf-meta-scope"> — {activeBatch.description.trim()}</span>
                          ) : null}
                        </>
                      )
                  : form.hasStageNumberField
                    ? (blankMode ? <span className="pdf-blank-line pdf-blank-line--sm" aria-hidden="true" /> : (v17.stageNumber?.trim() || '1'))
                    : `${formatNumber(form.portalStage)}. ${form.portalStageName}`}
            </strong>
          </div>
          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">
              {isConsolidated
                ? 'تاريخ آخر دفعة'
                : isMultiBatchMode
                  ? 'تاريخ الصب / التنفيذ'
                  : 'تاريخ الزيارة'}
            </span>
            <strong className={`pdf-meta-value${!blankMode && !batchDate ? ' pdf-meta-value--empty' : ''}`}>
              {blankMode ? (
                <span className="pdf-ltr-token" dir="ltr">____/__/__</span>
              ) : batchDate ? (
                <span className="pdf-ltr-token" dir="ltr">{formatSlashDate(batchDate)}</span>
              ) : (
                '—'
              )}
            </strong>
          </div>

          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">بداية المرحلة</span>
            <strong className={`pdf-meta-value${!blankMode && !stageStartDate ? ' pdf-meta-value--empty' : ''}`}>
              {blankMode ? (
                <span className="pdf-ltr-token" dir="ltr">____/__/__</span>
              ) : stageStartDate ? (
                <span className="pdf-ltr-token" dir="ltr">{formatSlashDate(stageStartDate)}</span>
              ) : (
                '—'
              )}
            </strong>
          </div>
          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">نهاية المرحلة</span>
            <strong className={`pdf-meta-value${!blankMode && !stageEndDate ? ' pdf-meta-value--empty' : ''}`}>
              {blankMode ? (
                <span className="pdf-ltr-token" dir="ltr">____/__/__</span>
              ) : stageEndDate ? (
                <span className="pdf-ltr-token" dir="ltr">{formatSlashDate(stageEndDate)}</span>
              ) : (
                '—'
              )}
            </strong>
          </div>
          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">اسم المشرف</span>
            <strong className={`pdf-meta-value${!blankMode && !supervisorDisplay ? ' pdf-meta-value--empty' : ''}`}>
              {blankMode ? (
                <span className="pdf-blank-line" aria-hidden="true" />
              ) : (
                supervisorDisplay || '—'
              )}
            </strong>
          </div>
          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">
              {isConsolidated
                ? 'إجمالي الإنجاز'
                : isMultiBatchMode
                  ? 'إنجاز الدفعة'
                  : 'نسبة الإنجاز'}
            </span>
            <strong className="pdf-meta-value pdf-meta-value--accent">
              {blankMode
                ? `___ / ${formatNumber(progress.totalItems)} ${form.layout === 'zone_matrix' ? 'منطقة' : 'بند'}`
                : `${formatNumber(progress.completedItems)} / ${formatNumber(progress.totalItems)} ${form.layout === 'zone_matrix' ? 'منطقة' : 'بند'}`}
            </strong>
          </div>

          {!blankMode && (
            <div className="pdf-meta-cell">
              <span className="pdf-meta-label">حالة الاعتماد</span>
              <strong
                className="pdf-meta-value"
                style={{
                  color:
                    (isConsolidated ? Boolean(v17.itemClosed) : activeBatch.status === 'completed')
                      ? '#15803d'
                      : '#b45309',
                }}
              >
                {(isConsolidated ? Boolean(v17.itemClosed) : activeBatch.status === 'completed')
                  ? 'معتمدة ومقفولة ✓'
                  : 'مسودة — غير معتمدة'}
              </strong>
            </div>
          )}

          {isConsolidated && !blankMode && (
            <div className="pdf-meta-cell pdf-meta-cell--full">
              <div className="pdf-batches-summary-head">
                <span className="pdf-meta-label">ملخص تنفيذ الدفعات</span>
                <span className="pdf-batches-summary-total">
                  تم التنفيذ على عدد <strong>{formatNumber(allBatches.length)}</strong>{' '}
                  {allBatches.length === 1 ? 'دفعة' : 'دفعات'}
                </span>
              </div>
              <table className="pdf-batches-summary-table" aria-label="تفاصيل الدفعات المنفذة">
                <thead>
                  <tr>
                    <th className="pdf-bs-col-name">الدفعة</th>
                    <th className="pdf-bs-col-date">التاريخ</th>
                    <th className="pdf-bs-col-scope">نطاق / تفاصيل الدفعة</th>
                    <th className="pdf-bs-col-status">الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {allBatches.map((b, idx) => {
                    const bName = b.name?.trim() || `الدفعة ${formatNumber(idx + 1)}`
                    const bDesc = b.description?.trim() || ''
                    const bPhotos = photoCountByBatchId.get(b.id) ?? 0
                    const isDone = b.status === 'completed'
                    return (
                      <tr key={b.id}>
                        <td className="pdf-bs-name">{bName}</td>
                        <td className="pdf-bs-date">
                          {b.date ? (
                            <span className="pdf-ltr-token" dir="ltr">
                              {formatSlashDate(b.date)}
                            </span>
                          ) : (
                            <span className="pdf-batches-summary-empty">—</span>
                          )}
                        </td>
                        <td className="pdf-bs-scope">
                          {bDesc || <span className="pdf-batches-summary-empty">—</span>}
                        </td>
                        <td className="pdf-bs-status">
                          <span className={`pdf-bs-pill${isDone ? ' is-done' : ''}`}>
                            {isDone ? 'مكتملة ✓' : 'جارية'}
                          </span>
                          {bPhotos > 0 && (
                            <span className="pdf-bs-photos">
                              {formatNumber(bPhotos)} {bPhotos === 1 ? 'صورة' : 'صور'}
                            </span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {form.headerNotice && (
          <div className="pdf-notice-bar" role="note">
            <strong>تنبيه:</strong> {form.headerNotice}
          </div>
        )}

        {/* Body: Either Standard Checklist Table OR F22 Zone Matrices */}
        {form.layout === 'zone_matrix' ? (
          <div className="pdf-matrices-stack">
            {(form.matrices ?? []).map((matrix) => {
              const cells = batchMatrices[String(matrix.matrixIndex)]?.cells ?? {}
              return (
                <section key={matrix.matrixIndex} className="pdf-matrix-block">
                  <div className="pdf-matrix-title">
                    {F22_MATRIX_TITLES[matrix.matrixIndex] ?? `جدول المناطق (${matrix.matrixIndex})`}
                  </div>
                  <div className="pdf-table-scroll">
                    <table className="pdf-matrix-table">
                      <thead>
                        <tr>
                          <th className="pdf-matrix-zone-col">المنطقة / الفراغ</th>
                          {matrix.columns.map((col, ci) => (
                            <th
                              key={ci}
                              className={col.trim() === 'الملاحظات' ? 'pdf-matrix-note-col' : 'pdf-matrix-check-col'}
                            >
                              {col}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {matrix.zones.map((zone, zi) => (
                          <tr key={zi}>
                            <td className="pdf-matrix-zone-cell">{zone}</td>
                            {matrix.columns.map((col, ci) => {
                              const isNoteCol = col.trim() === 'الملاحظات'
                              const cellVal = cells[`${zi}_${ci}`]
                              if (isNoteCol) {
                                return (
                                  <td key={ci} className="pdf-matrix-note-cell">
                                    {blankMode ? '' : (typeof cellVal === 'string' ? cellVal : '')}
                                  </td>
                                )
                              }
                              const checked = !blankMode && cellVal === true
                              return (
                                <td key={ci} className="pdf-matrix-check-cell">
                                  <span className={`pdf-checkbox pdf-checkbox--sm${checked ? ' is-checked' : ''}`}>
                                    {checked ? '✓' : ''}
                                  </span>
                                </td>
                              )
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )
            })}

            {form.fixedNotes && form.fixedNotes.length > 0 && (
              <section className="pdf-fixed-notes">
                <h3>ملاحظات تنفيذية ثابتة</h3>
                <ul>
                  {form.fixedNotes.map((note, idx) => {
                    const checked = !blankMode && Boolean(batchFixedNotes[idx])
                    return (
                      <li key={idx}>
                        <span className={`pdf-checkbox pdf-checkbox--sm${checked ? ' is-checked' : ''}`}>
                          {checked ? '✓' : ''}
                        </span>
                        <span>{note}</span>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )}
          </div>
        ) : (
          <div className="pdf-table-scroll">
            <table className="pdf-main-table">
              <thead>
                <tr>
                  <th className="pdf-col-num">م</th>
                  <th className="pdf-col-item">البند الهندسي</th>
                  <th className="pdf-col-check">التنفيذ</th>
                  <th className="pdf-col-notes">الملاحظات والصور</th>
                </tr>
              </thead>
              <tbody>
                {(form.sections ?? []).map((section, sIdx) => (
                  <PdfSectionRows
                    key={sIdx}
                    sectionTitle={section.title}
                    items={section.items}
                    itemsMap={batchItems}
                    byItemNumber={byItemNumber}
                    blankMode={blankMode}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* General Notes */}
        {!blankMode && generalNotes.trim() && (
          <section className="pdf-general-notes">
            <strong>
              ملاحظات عامة{' '}
              {isConsolidated
                ? '(مجمّعة من الدفعات)'
                : isMultiBatchMode
                  ? `(${activeBatch.name})`
                  : 'على الاستمارة'}
              :
            </strong>
            <p>{generalNotes}</p>
          </section>
        )}

        {/* Official Signatures & Approval Cards */}
        {!blankMode && submissionId && signatures.length > 0 ? (
          <footer className="pdf-signatures-grid">
            {signatures.map((sig) => (
              <div key={sig.id} className="pdf-signature-card">
                <h3 className="pdf-signature-role">
                  {signerRoleLabels[sig.signerRole]}
                  {sig.signerTitle ? ` — ${sig.signerTitle}` : ''}
                </h3>
                <p className="pdf-signature-name">
                  الاسم: <strong>{sig.signerName}</strong>
                </p>
                <div className="pdf-signature-img-wrap">
                  <img
                    className="pdf-signature-img"
                    src={`/api/projects/${encodeURIComponent(project.id)}/forms/submissions/${encodeURIComponent(submissionId)}/signatures/${encodeURIComponent(sig.id)}/content`}
                    alt={`توقيع ${sig.signerName}`}
                  />
                </div>
                <div className="pdf-signature-foot">
                  <span>توقيع إلكتروني معتمد ✓</span>
                  <span>
                    التاريخ:{' '}
                    <span className="pdf-ltr-token" dir="ltr">
                      {formatSlashDate(sig.createdAt.slice(0, 10))}
                    </span>
                  </span>
                </div>
              </div>
            ))}
          </footer>
        ) : (
          <footer className="pdf-signatures-grid">
            <div className="pdf-signature-card">
              <h3 className="pdf-signature-role">مشرف المشروع — الاسم والتوقيع</h3>
              <p className="pdf-signature-name">
                الاسم: <strong>{blankMode ? '______________________' : (supervisorDisplay || '—')}</strong>
              </p>
              <div className="pdf-signature-line" />
              <div className="pdf-signature-foot">
                <span>التوقيع</span>
                <span>التاريخ: <span className="pdf-ltr-token" dir="ltr">{blankMode ? '____ / __ / 2026' : (batchDate ? formatSlashDate(batchDate) : '____ / __ / 2026')}</span></span>
              </div>
            </div>

            <div className="pdf-signature-card">
              <h3 className="pdf-signature-role">مدير المشاريع — الاسم والتوقيع</h3>
              <p className="pdf-signature-name">
                الاسم: <strong>{blankMode ? '______________________' : (managerDisplay || '______________________')}</strong>
              </p>
              <div className="pdf-signature-line" />
              <div className="pdf-signature-foot">
                <span>التوقيع والختم</span>
                <span>التاريخ: <span className="pdf-ltr-token" dir="ltr">____ / __ / 2026</span></span>
              </div>
            </div>
          </footer>
        )}
      </article>

      {/* Compact Photo Appendix Pages (Active Batch or Consolidated Final Report — 4, 8, or 12 per A4 sheet) */}
      {photoPages.map((pagePhotos, pageIdx) => {
        const pageNumber = pageIdx + 2
        return (
          <article
            key={pageIdx}
            className="pdf-sheet pdf-sheet--appendix"
            aria-label={`ملحق التوثيق المصور — صفحة ${pageNumber}`}
          >
            <header className="pdf-appendix-head">
              <div className="pdf-appendix-head-right">
                <span className="pdf-appendix-code" dir="ltr">{form.code}</span>
                <h3>
                  ملحق التوثيق المصوّر
                  {isConsolidated
                    ? ' — التقرير النهائي الموحّد'
                    : isMultiBatchMode
                      ? ` — ${activeBatch.name}`
                      : ''}
                </h3>
              </div>
              <div className="pdf-appendix-head-left">
                <span className="pdf-appendix-density-pill">
                  {PHOTO_DENSITY_LABELS[effectiveDensity]}
                </span>
                <span className="pdf-appendix-page-num">
                  صفحة {formatNumber(pageNumber)} من {formatNumber(totalPagesEstimate)}
                </span>
              </div>
            </header>

            <div className={`pdf-photo-grid pdf-photo-grid--${effectiveDensity}`}>
              {pagePhotos.map((photo) => (
                <figure
                  key={photo.photoIndex}
                  id={`pdf-photo-${photo.photoIndex}`}
                  className="pdf-photo-card"
                >
                  <div className="pdf-photo-frame">
                    <span className="pdf-photo-badge-num">{photo.codeLabel}</span>
                    <span className="pdf-photo-badge-item">{photo.itemBadge}</span>
                    {isConsolidated && photo.batchLabel && (() => {
                      const bDesc = batchById.get(photo.batchId)?.description?.trim()
                      const badgeText = bDesc ? `${photo.batchLabel} — ${bDesc}` : photo.batchLabel
                      return (
                        <span className="pdf-photo-badge-batch" title={badgeText}>
                          {badgeText}
                        </span>
                      )
                    })()}
                    <img
                      src={photo.imageUrl}
                      alt={`${photo.codeLabel} — ${photo.caption}`}
                      loading="lazy"
                    />
                  </div>
                  <figcaption className="pdf-photo-caption">
                    <strong>{photo.caption}</strong>
                    <span dir="ltr">{formatSlashDate(photo.dateLabel)}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
          </article>
        )
      })}
    </div>
  )
}

function PdfSectionRows({
  sectionTitle,
  items,
  itemsMap,
  byItemNumber,
  blankMode,
}: {
  sectionTitle: string
  items: readonly V17FormItem[]
  itemsMap: Readonly<Record<string, V17ItemData>>
  byItemNumber: ReadonlyMap<number, IndexedPdfPhoto[]>
  blankMode: boolean
}) {
  return (
    <>
      <tr className="pdf-section-row">
        <td colSpan={4}>{sectionTitle}</td>
      </tr>
      {items.map((item) => {
        const data = itemsMap[String(item.number)]
        const checked = !blankMode && Boolean(data?.checked)
        const noteText = blankMode ? '' : (data?.note?.trim() ?? '')
        const photos = blankMode ? [] : (byItemNumber.get(item.number) ?? [])
        const multiSummary = item.itemType === 'multi_day' ? getMultiDaySummary(item, data) : null

        return (
          <tr key={item.number} className="pdf-item-row">
            <td className="pdf-cell-num">{formatNumber(item.number)}</td>
            <td className="pdf-cell-item">
              <div className="pdf-item-text">{item.text}</div>

              {item.itemType === 'multi_day' && multiSummary && !blankMode && (
                <div className="pdf-multiday-wrap">
                  {multiSummary.recordedCount > 0 ? (
                    <span className={`pdf-multiday-pill pdf-multiday-pill--${multiSummary.tone}`}>
                      {formatNumber(multiSummary.recordedCount)}{' '}
                      {multiSummary.recordedCount === 1 ? 'يوم' : 'أيام'}
                      {multiSummary.datesSummary ? ` (${multiSummary.datesSummary})` : ''} —{' '}
                      {multiSummary.isCompleted ? 'مكتمل' : 'جاري'}
                    </span>
                  ) : (
                    <span className="pdf-multiday-empty">لم تُسجّل أيام رش بعد</span>
                  )}
                </div>
              )}

              {item.itemType === 'multi_day' && blankMode && (
                <div className="pdf-multiday-blank">
                  {item.dayLabels && item.dayLabels.length > 0
                    ? item.dayLabels.map((lbl, idx) => (
                        <span key={idx} className="pdf-day-blank-box">☐ {lbl}</span>
                      ))
                    : 'أيام المتابعة / التواريخ: ........................................................'}
                </div>
              )}

              {item.itemType === 'subfields' && (
                <PdfSubfieldsTable item={item} data={data} blankMode={blankMode} />
              )}
            </td>
            <td className="pdf-cell-check">
              <span className={`pdf-checkbox${checked ? ' is-checked' : ''}`} aria-label={checked ? 'منفذ' : 'غير منفذ'}>
                {checked ? '✓' : ''}
              </span>
            </td>
            <td className="pdf-cell-notes">
              {noteText ? (
                <p className="pdf-note-text">{noteText}</p>
              ) : (
                !blankMode && photos.length === 0 && <span className="pdf-note-dash">—</span>
              )}
              {photos.length > 0 && (
                <div className="pdf-photo-refs">
                  {photos.map((p) => (
                    <a
                      key={p.photoIndex}
                      className="pdf-photo-ref-chip"
                      href={`#pdf-photo-${p.photoIndex}`}
                      title={`الانتقال إلى ${p.codeLabel} في ملحق الصور`}
                    >
                      {p.codeLabel} ↗
                    </a>
                  ))}
                </div>
              )}
            </td>
          </tr>
        )
      })}
    </>
  )
}
