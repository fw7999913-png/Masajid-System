import type {
  V17FormItem,
  V17FormPayload,
  V17FormTemplate,
  V17ItemData,
} from '../../../../shared/forms'
import type { ProjectRecord } from '../../../../shared/projects'
import { Icon } from '../../../shared/components/Icon'
import { formatNumber } from '../../../shared/lib/formatNumber'
import {
  computeLiveProgress,
  formatWeightPercent,
  getMultiDaySummary,
  type IndexedPdfPhoto,
} from '../domain/v17FormState'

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
  const cols = item.columns ?? []
  if (cols.length === 0) return null
  const values = data?.subfields ?? {}

  // Variant A: subRows matrix (e.g., F02 #13 اختبار هبوط الميدة: الميدة/الأعمدة/السقف × خلاط 1..4)
  if (item.subRows && item.subRows.length > 0) {
    return (
      <table className="pdf-subtable">
        <thead>
          <tr>
            <th>العنصر</th>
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

  // Variant B: multi-row entry table (e.g., F02 #1 أبعاد البيارة entryRows=2, F03 #1 entryRows=3)
  if (item.entryRows && item.entryRows > 0) {
    return (
      <table className="pdf-subtable">
        <thead>
          <tr>
            {cols.map((col, ci) => (
              <th key={ci}>{col}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: item.entryRows }, (_, ri) => (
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

  // Variant C: single-row labeled columns (e.g., F02 #14..17, F01 #3, F04 #11..14)
  return (
    <table className="pdf-subtable">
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
  form,
  v17,
  stageStartDate,
  stageEndDate,
  generalNotes,
  allPhotos,
  byItemNumber,
  photoDensity,
  blankMode,
}: {
  project: ProjectRecord
  form: V17FormTemplate
  v17: V17FormPayload
  stageStartDate: string
  stageEndDate: string
  generalNotes: string
  allPhotos: readonly IndexedPdfPhoto[]
  byItemNumber: ReadonlyMap<number, IndexedPdfPhoto[]>
  photoDensity: 12 | 16
  blankMode: boolean
}) {
  const progress = computeLiveProgress(form, v17)
  const photoPages = blankMode ? [] : chunkArray(allPhotos, photoDensity)
  const totalPagesEstimate = 1 + photoPages.length
  const projectCode = v17.projectCode?.trim() || `MSJ-${project.id.slice(0, 6).toUpperCase()}`
  const supervisorDisplay = v17.supervisorName?.trim() || project.supervisors[0]?.name || '—'
  const managerDisplay = v17.managerName?.trim() || ''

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
            </div>
          </div>
          <div className="pdf-banner-left">
            <span className="pdf-banner-weight">الوزن: {formatWeightPercent(form.weight)}</span>
            <span className="pdf-banner-page">
              {blankMode ? 'نسخة فارغة للطباعة' : `صفحة 1 من ${formatNumber(totalPagesEstimate)}`}
            </span>
          </div>
        </header>

        {/* Project Metadata Grid */}
        <section className="pdf-meta-grid" aria-label="بيانات المشروع والزيارة">
          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">اسم المسجد</span>
            <strong className="pdf-meta-value">
              {project.mosqueName || project.name}
              {project.area ? ` — ${project.area}` : ''}
            </strong>
          </div>
          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">رقم المشروع</span>
            <strong className="pdf-meta-value" dir="ltr">{projectCode}</strong>
          </div>
          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">
              {form.hasStageNumberField ? 'المرحلة رقم' : 'المرحلة الإنشائية'}
            </span>
            <strong className="pdf-meta-value">
              {form.hasStageNumberField
                ? (blankMode ? '______' : (v17.stageNumber?.trim() || '1'))
                : `${formatNumber(form.portalStage)}. ${form.portalStageName}`}
            </strong>
          </div>
          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">تاريخ الزيارة</span>
            <strong className="pdf-meta-value" dir="ltr">
              {blankMode ? '____-__-__' : (v17.visitDate || '—')}
            </strong>
          </div>

          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">بداية المرحلة</span>
            <strong className="pdf-meta-value" dir="ltr">
              {blankMode ? '____-__-__' : (stageStartDate || '—')}
            </strong>
          </div>
          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">نهاية المرحلة</span>
            <strong className="pdf-meta-value" dir="ltr">
              {blankMode ? '____-__-__' : (stageEndDate || '—')}
            </strong>
          </div>
          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">اسم المشرف</span>
            <strong className="pdf-meta-value">
              {blankMode ? '___________________' : supervisorDisplay}
            </strong>
          </div>
          <div className="pdf-meta-cell">
            <span className="pdf-meta-label">نسبة الإنجاز</span>
            <strong className="pdf-meta-value pdf-meta-value--accent">
              {blankMode
                ? `___ / ${formatNumber(progress.totalItems)} ${form.layout === 'zone_matrix' ? 'منطقة' : 'بند'}`
                : `${formatNumber(progress.completedItems)} / ${formatNumber(progress.totalItems)} ${form.layout === 'zone_matrix' ? 'منطقة' : 'بند'}`}
            </strong>
          </div>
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
              const cells = v17.matrices?.[String(matrix.matrixIndex)]?.cells ?? {}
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
                    const checked = !blankMode && Boolean(v17.fixedNotesChecked?.[idx])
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
                    v17={v17}
                    byItemNumber={byItemNumber}
                    blankMode={blankMode}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* General Notes (if any) */}
        {!blankMode && generalNotes.trim() && (
          <section className="pdf-general-notes">
            <strong>ملاحظات عامة على الاستمارة:</strong>
            <p>{generalNotes}</p>
          </section>
        )}

        {/* Official Signatures & Approval Cards */}
        <footer className="pdf-signatures-grid">
          <div className="pdf-signature-card">
            <h3 className="pdf-signature-role">مشرف المشروع — الاسم والتوقيع</h3>
            <p className="pdf-signature-name">
              الاسم: <strong>{blankMode ? '______________________' : supervisorDisplay}</strong>
            </p>
            <div className="pdf-signature-line" />
            <div className="pdf-signature-foot">
              <span>التوقيع</span>
              <span dir="ltr">التاريخ: {blankMode ? '____ / __ / 2026' : (v17.visitDate || '____ / __ / 2026')}</span>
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
              <span dir="ltr">التاريخ: ____ / __ / 2026</span>
            </div>
          </div>
        </footer>
      </article>

      {/* Compact Photo Appendix Pages (12 photos 3×4 OR 16 photos 4×4 per A4 sheet) */}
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
                <h3>ملحق التوثيق المصوّر المضغوط</h3>
              </div>
              <div className="pdf-appendix-head-left">
                <span className="pdf-appendix-density-pill">
                  {photoDensity === 12 ? 'نسق 12 صورة/صفحة (3×4)' : 'نسق 16 صورة/صفحة (4×4)'}
                </span>
                <span className="pdf-appendix-page-num">
                  صفحة {formatNumber(pageNumber)} من {formatNumber(totalPagesEstimate)}
                </span>
              </div>
            </header>

            <div className={`pdf-photo-grid pdf-photo-grid--${photoDensity}`}>
              {pagePhotos.map((photo) => (
                <figure
                  key={photo.photoIndex}
                  id={`pdf-photo-${photo.photoIndex}`}
                  className="pdf-photo-card"
                >
                  <div className="pdf-photo-frame">
                    <span className="pdf-photo-badge-num">{photo.codeLabel}</span>
                    <span className="pdf-photo-badge-item">{photo.itemBadge}</span>
                    <img
                      src={photo.imageUrl}
                      alt={`${photo.codeLabel} — ${photo.caption}`}
                      loading="lazy"
                    />
                  </div>
                  <figcaption className="pdf-photo-caption">
                    <strong>{photo.caption}</strong>
                    <span dir="ltr">{photo.dateLabel}</span>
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
  v17,
  byItemNumber,
  blankMode,
}: {
  sectionTitle: string
  items: readonly V17FormItem[]
  v17: V17FormPayload
  byItemNumber: ReadonlyMap<number, IndexedPdfPhoto[]>
  blankMode: boolean
}) {
  return (
    <>
      <tr className="pdf-section-row">
        <td colSpan={4}>{sectionTitle}</td>
      </tr>
      {items.map((item) => {
        const data = v17.items?.[String(item.number)]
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
