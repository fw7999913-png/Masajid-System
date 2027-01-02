import { useEffect, useId, useRef, useState } from 'react'
import associationLogo from '../../../assets/association-logo.png'
import { formatInvNumber, type InvItemDto } from '../domain/contracts'
import {
  computeAnnualItemRow,
  DEFAULT_ANNUAL_TABLE_HEADERS,
  DEFAULT_INV_COMMITTEE,
  formatHandoverMosqueBanner,
  INV_ANNUAL_SECTIONS,
  INV_OFFICIAL_LETTERHEAD,
  INV_SURVEY_INITIATIVES,
  INV_SURVEY_OPTIONS,
  INV_SURVEY_QUESTIONS,
  normalizeInvCategoryCode,
  toInvEnglishDigits,
  type InvAnnualTableHeaders,
  type InvCommitteeConfig,
  type InvHandoverDocumentData,
  type InvOfficialFormKey,
} from '../domain/officialForms'
import type { InvSurveyOptionKey, InvSurveyQuestionKey } from '../domain/surveySchema'

const A4_CANONICAL_WIDTH = 794

function WaveLetterhead({ idPrefix }: { idPrefix: string }) {
  return (
    <header className="inv-a4-wave-header">
      <svg
        className="inv-a4-wave-svg"
        viewBox="0 0 794 156"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={`${idPrefix}-grey`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#cfd4d8" />
            <stop offset="52%" stopColor="#eef0f2" />
            <stop offset="100%" stopColor="#ffffff" />
          </linearGradient>
          <linearGradient id={`${idPrefix}-dark`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#005647" />
            <stop offset="100%" stopColor="#006b58" />
          </linearGradient>
          <linearGradient id={`${idPrefix}-light`} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#00a583" />
            <stop offset="55%" stopColor="#009a78" />
            <stop offset="100%" stopColor="#00896b" />
          </linearGradient>
        </defs>
        <rect x="0" y="0" width="794" height="156" fill={`url(#${idPrefix}-grey)`} />
        <path
          d="M 245 0 L 315 0 C 448 64, 595 144, 794 130 L 794 135 C 588 158, 434 78, 245 0 Z"
          fill={`url(#${idPrefix}-dark)`}
        />
        <path
          d="M 0 0 L 265 0 C 420 74, 576 150, 794 132 L 794 136 C 594 162, 438 106, 272 80 C 166 64, 72 86, 0 132 Z"
          fill={`url(#${idPrefix}-light)`}
        />
      </svg>
      <div className="inv-a4-wave-logo">
        <img
          src={associationLogo}
          alt={INV_OFFICIAL_LETTERHEAD.organizationNameAr}
          className="inv-a4-wave-logo-img"
        />
      </div>
    </header>
  )
}

function DarkGreenFooter() {
  return (
    <footer className="inv-a4-dg-footer-wrap">
      <div className="inv-a4-dg-footer">
        <div className="inv-a4-dg-col inv-a4-dg-col--right">
          <div className="inv-a4-dg-line">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true">
              <path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.61 21 3 13.39 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.46.57 3.58a1 1 0 0 1-.25 1.01l-2.2 2.2z" />
            </svg>
            <span className="inv-num">{INV_OFFICIAL_LETTERHEAD.footerPhone}</span>
          </div>
          <div className="inv-a4-dg-line">
            <svg
              viewBox="0 0 24 24"
              width="13"
              height="13"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <rect x="6" y="2" width="12" height="20" rx="2" />
              <line x1="12" y1="18" x2="12.01" y2="18" />
            </svg>
            <span className="inv-num">{INV_OFFICIAL_LETTERHEAD.footerMobile}</span>
          </div>
        </div>

        <div className="inv-a4-dg-col inv-a4-dg-col--center">
          {INV_OFFICIAL_LETTERHEAD.footerAddressAr}
        </div>

        <div className="inv-a4-dg-col inv-a4-dg-col--left">
          <div className="inv-a4-dg-line">
            <span className="inv-num">{INV_OFFICIAL_LETTERHEAD.footerEmail}</span>
            <svg
              viewBox="0 0 24 24"
              width="13"
              height="13"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <rect x="2" y="4" width="20" height="16" rx="2" />
              <path d="m22 7-10 7L2 7" />
            </svg>
          </div>
          <div className="inv-a4-dg-line">
            <span className="inv-num">{INV_OFFICIAL_LETTERHEAD.footerWebsite}</span>
            <svg
              viewBox="0 0 24 24"
              width="13"
              height="13"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="2" y1="12" x2="22" y2="12" />
              <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
            </svg>
          </div>
        </div>
      </div>
    </footer>
  )
}

function CommitteeSignatures({
  committee,
  compact,
}: {
  committee: InvCommitteeConfig
  compact: boolean
}) {
  return (
    <div className={`inv-a4-comm-sigs${compact ? ' is-compact' : ''}`}>
      <div>
        <div className="inv-a4-comm-heading">أعضاء لجنة الجرد:</div>
        {committee.members.map((member, idx) => (
          <div key={`${member}-${idx}`}>
            <span className="inv-num">{idx + 1}</span>- {member}
          </div>
        ))}
      </div>
      {committee.chairman && (
        <div className="inv-a4-comm-chair">
          <div className="inv-a4-comm-heading">رئيس اللجنة</div>
          <div>{committee.chairman}</div>
        </div>
      )}
    </div>
  )
}

export interface OfficialFormSheetProps {
  selectedFormKey: InvOfficialFormKey
  yearNumber: number
  annualItems: InvItemDto[]
  committee?: InvCommitteeConfig
  tableHeaders?: InvAnnualTableHeaders
  customTexts?: Record<string, string>
  handoverData: InvHandoverDocumentData | null
  editMode?: boolean
  onUpdateCustomText?: (key: string, value: string) => void
  onUpdateHandoverField?: (
    field:
      | 'title'
      | 'intro'
      | 'delivererTitle'
      | 'receiverTitle'
      | 'mosque'
      | 'deliverer'
      | 'receiver'
      | 'date'
      | 'mobile'
      | 'idNum'
      | 'regNum',
    value: string,
  ) => void
  onUpdateDualRow?: (
    rowId: string,
    field: 'elec' | 'elecQty' | 'plumb' | 'plumbQty' | 'note',
    value: string,
  ) => void
  onUpdateStandardRow?: (rowId: string, field: 'item' | 'qty' | 'note', value: string) => void
  onDeleteHandoverRow?: (rowId: string) => void
  onToggleSurveyInitiative?: (initiative: string) => void
  onSelectSurveyAnswer?: (questionKey: InvSurveyQuestionKey, optionKey: InvSurveyOptionKey) => void
  onUpdateSurveyText?: (
    field: 'suggestions' | 'adminMessage' | 'newsChannel' | 'respondentName' | 'respondentPhone',
    value: string,
  ) => void
}

export function OfficialFormSheet({
  selectedFormKey,
  yearNumber,
  annualItems,
  committee = DEFAULT_INV_COMMITTEE,
  tableHeaders = DEFAULT_ANNUAL_TABLE_HEADERS,
  customTexts = {},
  handoverData,
  editMode = false,
  onUpdateCustomText,
  onUpdateHandoverField,
  onUpdateDualRow,
  onUpdateStandardRow,
  onDeleteHandoverRow,
  onToggleSurveyInitiative,
  onSelectSurveyAnswer,
  onUpdateSurveyText,
}: OfficialFormSheetProps) {
  const uid = useId().replace(/:/g, '')
  const stageRef = useRef<HTMLDivElement | null>(null)
  const contentRef = useRef<HTMLDivElement | null>(null)
  const [scale, setScale] = useState<number>(1)
  const [naturalHeight, setNaturalHeight] = useState<number>(1123)

  useEffect(() => {
    const stageEl = stageRef.current
    const contentEl = contentRef.current
    if (!stageEl || !contentEl) return

    const updateMetrics = () => {
      const available = stageEl.clientWidth
      const nextScale =
        available > 0 ? Math.min(1, Math.max(0.32, (available - 4) / A4_CANONICAL_WIDTH)) : 1
      setScale(nextScale)
      const measuredH = contentEl.scrollHeight || contentEl.offsetHeight || 1123
      setNaturalHeight(measuredH)
    }

    updateMetrics()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateMetrics)
      return () => window.removeEventListener('resize', updateMetrics)
    }
    const ro = new ResizeObserver(updateMetrics)
    ro.observe(stageEl)
    ro.observe(contentEl)
    return () => ro.disconnect()
  }, [selectedFormKey, annualItems.length, handoverData, editMode])

  const getText = (key: string, fallback: string) =>
    customTexts[key] !== undefined && customTexts[key] !== '' ? customTexts[key]! : fallback

  const scaledHeight = Math.ceil(naturalHeight * scale)
  const isAnnual = selectedFormKey === 'inventory12'
  const nextYear = yearNumber + 1

  return (
    <div ref={stageRef} className="inv-a4-ref-viewport" aria-label="معاينة الاستمارة الرسمية A4">
      <div
        className="inv-a4-ref-scalebox"
        style={{
          inlineSize: `${Math.round(A4_CANONICAL_WIDTH * scale)}px`,
          blockSize: `${scaledHeight}px`,
        }}
      >
        <div
          ref={contentRef}
          className="inv-a4-ref-stack"
          style={
            scale < 1
              ? {
                  transform: `scale(${scale})`,
                  transformOrigin: 'top right',
                }
              : undefined
          }
        >
          {isAnnual ? (
            <>
              {/* Sheet 1: Committee Decision */}
              <article className="inv-a4-ref-sheet" id="inv-pdf-sheet-1">
                <WaveLetterhead idPrefix={`${uid}-p1`} />
                <div className="inv-a4-ref-body inv-a4-ref-body--decision">
                  <div>
                    <h2
                      className={`inv-a4-ref-title${editMode ? ' is-editable' : ''}`}
                      contentEditable={editMode}
                      suppressContentEditableWarning
                      onBlur={(e) =>
                        onUpdateCustomText?.('p1_title', toInvEnglishDigits(e.currentTarget.textContent).trim())
                      }
                    >
                      {getText('p1_title', 'قرار تشكيل لجنة الجرد السنوي')}
                    </h2>

                    <div
                      className={`inv-a4-ref-greet-right${editMode ? ' is-editable' : ''}`}
                      contentEditable={editMode}
                      suppressContentEditableWarning
                      onBlur={(e) =>
                        onUpdateCustomText?.('p1_g1', toInvEnglishDigits(e.currentTarget.textContent).trim())
                      }
                    >
                      {getText('p1_g1', 'الأخوة الكرام /')}
                    </div>

                    <div
                      className={`inv-a4-ref-greet-center${editMode ? ' is-editable' : ''}`}
                      contentEditable={editMode}
                      suppressContentEditableWarning
                      onBlur={(e) =>
                        onUpdateCustomText?.('p1_g2', toInvEnglishDigits(e.currentTarget.textContent).trim())
                      }
                    >
                      {getText('p1_g2', 'السلام عليكم ورحمة الله وبركاته ، وبعد:')}
                    </div>

                    <p
                      className={`inv-a4-ref-decision-text${editMode ? ' is-editable' : ''}`}
                      contentEditable={editMode}
                      suppressContentEditableWarning
                      onBlur={(e) =>
                        onUpdateCustomText?.(
                          'p1_decision',
                          toInvEnglishDigits(e.currentTarget.textContent).trim(),
                        )
                      }
                    >
                      {getText(
                        'p1_decision',
                        toInvEnglishDigits(
                          (committee.decisionText || DEFAULT_INV_COMMITTEE.decisionText).replace(
                            /\{YEAR\}/g,
                            String(yearNumber),
                          ),
                        ),
                      )}
                    </p>

                    <table className="inv-a4-ref-table inv-a4-ref-table--sparse">
                      <thead>
                        <tr>
                          <th style={{ inlineSize: '14%' }}>م</th>
                          <th style={{ inlineSize: '54%' }}>الاسم</th>
                          <th style={{ inlineSize: '32%' }}>الصفة</th>
                        </tr>
                      </thead>
                      <tbody>
                        {committee.chairman && (
                          <tr>
                            <td>
                              <span className="inv-num">1</span>
                            </td>
                            <td className="is-bold">{committee.chairman}</td>
                            <td>رئيس اللجنة</td>
                          </tr>
                        )}
                        {committee.members.map((member, idx) => (
                          <tr key={`${member}-${idx}`}>
                            <td>
                              <span className="inv-num">
                                {(committee.chairman ? 2 : 1) + idx}
                              </span>
                            </td>
                            <td className="is-semibold">{member}</td>
                            <td>عضو لجنة الجرد</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {committee.ceo ? (
                    <div className="inv-a4-ref-ceo-wrap">
                      <div className="inv-a4-ref-ceo-box">
                        <div className="inv-a4-ref-ceo-title">المسؤول التنفيذي</div>
                        <div className="inv-a4-ref-ceo-name">{committee.ceo}</div>
                      </div>
                    </div>
                  ) : (
                    <div />
                  )}
                </div>
                <DarkGreenFooter />
              </article>

              {/* Sheets 2–11: 5 Inventory Categories (2 pages per category) */}
              {INV_ANNUAL_SECTIONS.filter((sec) => sec.categoryCode !== 'assets').map((sec) => {
                const secItems = annualItems
                  .filter((it) => normalizeInvCategoryCode(it.categoryCode) === sec.categoryCode)
                  .map(computeAnnualItemRow)
                const secTitle = getText(
                  `cat_title_${sec.categoryCode}`,
                  `${sec.fullTitleAr} ${yearNumber}م`,
                )
                const density =
                  secItems.length > 14 ? 'dense' : secItems.length > 6 ? 'medium' : 'sparse'

                return (
                  <div key={sec.categoryCode} className="inv-a4-ref-pair">
                    <article className="inv-a4-ref-sheet" id={`inv-pdf-sheet-${sec.page1}`}>
                      <WaveLetterhead idPrefix={`${uid}-p${sec.page1}`} />
                      <div className="inv-a4-ref-body">
                        <div>
                          <h2
                            className={`inv-a4-ref-title${editMode ? ' is-editable' : ''}`}
                            contentEditable={editMode}
                            suppressContentEditableWarning
                            onBlur={(e) =>
                              onUpdateCustomText?.(
                                `cat_title_${sec.categoryCode}`,
                                toInvEnglishDigits(e.currentTarget.textContent).trim(),
                              )
                            }
                          >
                            {secTitle}
                          </h2>
                          <table className={`inv-a4-ref-table inv-a4-ref-table--${density}`}>
                            <thead>
                              <tr>
                                <th style={{ inlineSize: '44%' }}>{tableHeaders.item}</th>
                                <th style={{ inlineSize: '18%' }}>{tableHeaders.opening}</th>
                                <th style={{ inlineSize: '20%' }}>{tableHeaders.inQty}</th>
                                <th style={{ inlineSize: '18%' }}>{tableHeaders.total}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {secItems.length > 0 ? (
                                secItems.map((row) => (
                                  <tr key={row.id}>
                                    <td className="is-semibold">{row.nameAr}</td>
                                    <td>
                                      <span className="inv-num">
                                        {formatInvNumber(row.opening)}
                                      </span>
                                    </td>
                                    <td>
                                      <span className="inv-num">
                                        {formatInvNumber(row.supplied)}
                                      </span>
                                    </td>
                                    <td className="is-bold">
                                      <span className="inv-num">
                                        {formatInvNumber(row.total)}
                                      </span>
                                    </td>
                                  </tr>
                                ))
                              ) : (
                                <tr>
                                  <td colSpan={4} className="inv-a4-ref-empty-row">
                                    لا توجد أصناف مسجلة في هذا القسم
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                        <CommitteeSignatures
                          committee={committee}
                          compact={secItems.length > 12}
                        />
                      </div>
                      <DarkGreenFooter />
                    </article>

                    <article className="inv-a4-ref-sheet" id={`inv-pdf-sheet-${sec.page2}`}>
                      <WaveLetterhead idPrefix={`${uid}-p${sec.page2}`} />
                      <div className="inv-a4-ref-body">
                        <div>
                          <h2 className="inv-a4-ref-title">{secTitle}</h2>
                          <table className={`inv-a4-ref-table inv-a4-ref-table--${density}`}>
                            <thead>
                              <tr>
                                <th rowSpan={2} style={{ inlineSize: '34%' }}>
                                  {tableHeaders.item}
                                </th>
                                <th rowSpan={2} style={{ inlineSize: '12%' }}>
                                  {tableHeaders.total}
                                </th>
                                <th rowSpan={2} style={{ inlineSize: '16%' }}>
                                  {tableHeaders.outQty}
                                </th>
                                <th colSpan={2} style={{ inlineSize: '18%' }}>
                                  {tableHeaders.diff}
                                </th>
                                <th rowSpan={2} style={{ inlineSize: '20%' }}>
                                  {tableHeaders.carry}{' '}
                                  <span className="inv-num">{nextYear}</span>م
                                </th>
                              </tr>
                              <tr>
                                <th>{tableHeaders.deficit}</th>
                                <th>{tableHeaders.surplus}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {secItems.length > 0 ? (
                                secItems.map((row) => (
                                  <tr key={row.id}>
                                    <td className="is-semibold">{row.nameAr}</td>
                                    <td>
                                      <span className="inv-num">
                                        {formatInvNumber(row.total)}
                                      </span>
                                    </td>
                                    <td>
                                      <span className="inv-num">
                                        {formatInvNumber(row.dispensed)}
                                      </span>
                                    </td>
                                    <td>
                                      <span className="inv-num">
                                        {formatInvNumber(row.deficit)}
                                      </span>
                                    </td>
                                    <td>
                                      <span className="inv-num">
                                        {formatInvNumber(row.surplus)}
                                      </span>
                                    </td>
                                    <td className="is-bold">
                                      <span className="inv-num">
                                        {formatInvNumber(row.carry)}
                                      </span>
                                    </td>
                                  </tr>
                                ))
                              ) : (
                                <tr>
                                  <td colSpan={6} className="inv-a4-ref-empty-row">
                                    لا توجد أصناف مسجلة في هذا القسم
                                  </td>
                                </tr>
                              )}
                            </tbody>
                          </table>
                        </div>
                        <CommitteeSignatures
                          committee={committee}
                          compact={secItems.length > 12}
                        />
                      </div>
                      <DarkGreenFooter />
                    </article>
                  </div>
                )
              })}

              {/* Sheet 12: Association Assets */}
              {(() => {
                const assetItems = annualItems
                  .filter((it) => normalizeInvCategoryCode(it.categoryCode) === 'assets')
                  .map(computeAnnualItemRow)
                return (
                  <article className="inv-a4-ref-sheet" id="inv-pdf-sheet-12">
                    <WaveLetterhead idPrefix={`${uid}-p12`} />
                    <div className="inv-a4-ref-body">
                      <div>
                        <h2
                          className={`inv-a4-ref-title${editMode ? ' is-editable' : ''}`}
                          contentEditable={editMode}
                          suppressContentEditableWarning
                          onBlur={(e) =>
                            onUpdateCustomText?.(
                              'cat_title_assets',
                              toInvEnglishDigits(e.currentTarget.textContent).trim(),
                            )
                          }
                        >
                          {getText('cat_title_assets', 'استمارة جرد موجودات الجمعية')}
                        </h2>
                        <table className="inv-a4-ref-table inv-a4-ref-table--dense">
                          <thead>
                            <tr>
                              <th style={{ inlineSize: '52%' }}>{tableHeaders.item}</th>
                              <th style={{ inlineSize: '12%' }}>{tableHeaders.astQty}</th>
                              <th style={{ inlineSize: '16%' }}>{tableHeaders.astCond}</th>
                              <th style={{ inlineSize: '20%' }}>{tableHeaders.astLoc}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {assetItems.length > 0 ? (
                              assetItems.map((row) => (
                                <tr key={row.id}>
                                  <td className="is-semibold">{row.nameAr}</td>
                                  <td className="is-bold">
                                    <span className="inv-num">
                                      {formatInvNumber(row.opening)}
                                    </span>
                                  </td>
                                  <td>{row.condition}</td>
                                  <td>{row.location}</td>
                                </tr>
                              ))
                            ) : (
                              <tr>
                                <td colSpan={4} className="inv-a4-ref-empty-row">
                                  لا توجد موجودات مسجلة في هذه السنة
                                </td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                      <CommitteeSignatures committee={committee} compact />
                    </div>
                    <DarkGreenFooter />
                  </article>
                )
              })()}
            </>
          ) : handoverData ? (
            <>
              {/* Handover Sheet 1 */}
              <article className="inv-a4-ref-sheet" id="inv-pdf-sheet-1">
                <WaveLetterhead idPrefix={`${uid}-ho1`} />
                <div className="inv-a4-ref-body inv-a4-ref-body--handover">
                  <div>
                    <h2
                      className={`inv-a4-ref-title${editMode ? ' is-editable' : ''}`}
                      contentEditable={editMode}
                      suppressContentEditableWarning
                      onBlur={(e) =>
                        onUpdateHandoverField?.(
                          'title',
                          toInvEnglishDigits(e.currentTarget.textContent).trim(),
                        )
                      }
                    >
                      {handoverData.title}
                    </h2>

                    <div className="inv-a4-ref-mosque-banner">
                      {formatHandoverMosqueBanner(
                        handoverData.mosqueBannerTemplate,
                        handoverData.mosque,
                        handoverData.district,
                      )}
                    </div>

                    <p
                      className={`inv-a4-ref-handover-intro${editMode ? ' is-editable' : ''}`}
                      contentEditable={editMode}
                      suppressContentEditableWarning
                      onBlur={(e) =>
                        onUpdateHandoverField?.(
                          'intro',
                          toInvEnglishDigits(e.currentTarget.textContent).trim(),
                        )
                      }
                    >
                      {handoverData.intro}
                    </p>

                    {handoverData.layoutType === 'mnt_dual' ? (
                      <table className="inv-a4-ref-table inv-a4-ref-table--dense">
                        <thead>
                          <tr>
                            <th style={{ inlineSize: '6%' }}>ت</th>
                            <th style={{ inlineSize: '28%' }}>أدوات الكهرباء</th>
                            <th style={{ inlineSize: '9%' }}>الكمية</th>
                            <th style={{ inlineSize: '28%' }}>أدوات السباكة</th>
                            <th style={{ inlineSize: '9%' }}>الكمية</th>
                            <th style={{ inlineSize: '20%' }}>ملاحظات</th>
                          </tr>
                        </thead>
                        <tbody>
                          {handoverData.dualRows.map((r, idx) => (
                            <tr key={r.id}>
                              <td>
                                {editMode && handoverData.dualRows.length > 1 && (
                                  <button
                                    type="button"
                                    className="inv-a4-ref-del-row"
                                    title="حذف الصف"
                                    onClick={() => onDeleteHandoverRow?.(r.id)}
                                  >
                                    ✕
                                  </button>
                                )}
                                <span className="inv-num">{idx + 1}</span>
                              </td>
                              <td
                                className={`is-semibold${editMode ? ' is-editable' : ''}`}
                                contentEditable={editMode}
                                suppressContentEditableWarning
                                onBlur={(e) =>
                                  onUpdateDualRow?.(
                                    r.id,
                                    'elec',
                                    toInvEnglishDigits(e.currentTarget.textContent).trim(),
                                  )
                                }
                              >
                                {r.elec}
                              </td>
                              <td className="is-bold">
                                <span className="inv-num">{r.elecQty}</span>
                              </td>
                              <td
                                className={`is-semibold${editMode ? ' is-editable' : ''}`}
                                contentEditable={editMode}
                                suppressContentEditableWarning
                                onBlur={(e) =>
                                  onUpdateDualRow?.(
                                    r.id,
                                    'plumb',
                                    toInvEnglishDigits(e.currentTarget.textContent).trim(),
                                  )
                                }
                              >
                                {r.plumb}
                              </td>
                              <td className="is-bold">
                                <span className="inv-num">{r.plumbQty}</span>
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="inv-a4-ref-input"
                                  value={r.note}
                                  aria-label={`ملاحظات صف ${idx + 1}`}
                                  onChange={(e) =>
                                    onUpdateDualRow?.(
                                      r.id,
                                      'note',
                                      toInvEnglishDigits(e.target.value),
                                    )
                                  }
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    ) : (
                      <table
                        className={`inv-a4-ref-table inv-a4-ref-table--${
                          handoverData.standardRows.length > 7 ? 'medium' : 'sparse'
                        }`}
                      >
                        <thead>
                          <tr>
                            <th style={{ inlineSize: '9%' }}>ت</th>
                            <th style={{ inlineSize: '53%' }}>الصنف</th>
                            <th style={{ inlineSize: '16%' }}>الكمية</th>
                            <th style={{ inlineSize: '22%' }}>ملاحظات</th>
                          </tr>
                        </thead>
                        <tbody>
                          {handoverData.standardRows.map((r, idx) => (
                            <tr key={r.id}>
                              <td>
                                {editMode && handoverData.standardRows.length > 1 && (
                                  <button
                                    type="button"
                                    className="inv-a4-ref-del-row"
                                    title="حذف الصف"
                                    onClick={() => onDeleteHandoverRow?.(r.id)}
                                  >
                                    ✕
                                  </button>
                                )}
                                <span className="inv-num">{idx + 1}</span>
                              </td>
                              <td
                                className={`is-semibold${editMode ? ' is-editable' : ''}`}
                                contentEditable={editMode}
                                suppressContentEditableWarning
                                onBlur={(e) =>
                                  onUpdateStandardRow?.(
                                    r.id,
                                    'item',
                                    toInvEnglishDigits(e.currentTarget.textContent).trim(),
                                  )
                                }
                              >
                                {r.item}
                              </td>
                              <td className="is-bold">
                                <span className="inv-num">{r.qty}</span>
                              </td>
                              <td>
                                <input
                                  type="text"
                                  className="inv-a4-ref-input"
                                  value={r.note}
                                  aria-label={`ملاحظات صف ${idx + 1}`}
                                  onChange={(e) =>
                                    onUpdateStandardRow?.(
                                      r.id,
                                      'note',
                                      toInvEnglishDigits(e.target.value),
                                    )
                                  }
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {/* Signatures Box (with Auto-Embedded E-Signature) */}
                  <div className="inv-a4-ref-sig-card">
                    <div className="inv-a4-ref-sig-grid">
                      <div>
                        <div className="inv-a4-ref-sig-heading">{handoverData.delivererTitle}</div>
                        <div className="inv-a4-ref-sig-field">
                          <span>الاسم /</span>
                          <input
                            type="text"
                            className="inv-a4-ref-input"
                            value={handoverData.deliverer}
                            onChange={(e) =>
                              onUpdateHandoverField?.(
                                'deliverer',
                                toInvEnglishDigits(e.target.value),
                              )
                            }
                          />
                        </div>
                        <div>التوقيع / ................................</div>
                        <div className="inv-a4-ref-sig-field">
                          <span>التاريخ /</span>
                          <input
                            type="text"
                            className="inv-a4-ref-input inv-num"
                            placeholder={`${yearNumber} /   /  `}
                            value={handoverData.date}
                            onChange={(e) =>
                              onUpdateHandoverField?.('date', toInvEnglishDigits(e.target.value))
                            }
                          />
                        </div>
                      </div>

                      <div>
                        <div className="inv-a4-ref-sig-heading">{handoverData.receiverTitle}</div>
                        <div className="inv-a4-ref-sig-field">
                          <span>الاسم /</span>
                          <input
                            type="text"
                            className="inv-a4-ref-input"
                            value={handoverData.receiver}
                            onChange={(e) =>
                              onUpdateHandoverField?.(
                                'receiver',
                                toInvEnglishDigits(e.target.value),
                              )
                            }
                          />
                        </div>

                        <div className="inv-a4-ref-sig-esign-row">
                          <span>التوقيع /</span>
                          {handoverData.esign.hasElectronicSignature
                          && handoverData.esign.signatureData ? (
                            <div
                              className="inv-a4-ref-esign-pill"
                              aria-label="توقيع الإمام الإلكتروني المحفوظ"
                            >
                              <span className="inv-a4-ref-esign-badge">✓ موقّع إلكترونياً</span>
                              <img
                                src={handoverData.esign.signatureData}
                                alt={`توقيع ${handoverData.esign.signerName || 'الإمام'}`}
                                className="inv-a4-ref-esign-img"
                              />
                              {handoverData.esign.signedAtFormatted && (
                                <span className="inv-a4-ref-esign-time inv-num">
                                  ({handoverData.esign.signedAtFormatted})
                                </span>
                              )}
                            </div>
                          ) : (
                            <span>................................</span>
                          )}
                        </div>

                        <div className="inv-a4-ref-sig-field">
                          <span>الجوال /</span>
                          <input
                            type="text"
                            className="inv-a4-ref-input inv-num"
                            value={handoverData.mobile}
                            onChange={(e) =>
                              onUpdateHandoverField?.('mobile', toInvEnglishDigits(e.target.value))
                            }
                          />
                        </div>
                        <div className="inv-a4-ref-sig-field">
                          <span>الهوية /</span>
                          <input
                            type="text"
                            className="inv-a4-ref-input inv-num"
                            value={handoverData.idNum}
                            onChange={(e) =>
                              onUpdateHandoverField?.('idNum', toInvEnglishDigits(e.target.value))
                            }
                          />
                        </div>
                      </div>
                    </div>

                    <div className="inv-a4-ref-reg-line">
                      <span>رقم التسجيل في القاعدة:</span>
                      <input
                        type="text"
                        className="inv-a4-ref-input inv-num inv-a4-ref-input--reg"
                        placeholder="................"
                        value={handoverData.regNum}
                        onChange={(e) =>
                          onUpdateHandoverField?.('regNum', toInvEnglishDigits(e.target.value))
                        }
                      />
                    </div>
                  </div>
                </div>
                <DarkGreenFooter />
              </article>

              {/* Handover Sheet 2: Beneficiary Satisfaction Survey */}
              <article className="inv-a4-ref-sheet" id="inv-pdf-sheet-2">
                <WaveLetterhead idPrefix={`${uid}-ho2`} />
                <div className="inv-a4-ref-body inv-a4-ref-body--handover">
                  <div>
                    <h2 className="inv-a4-ref-title">استبانة تقويم مدى رضى المستفيدين</h2>
                    <p className="inv-a4-ref-survey-intro">
                      نأمل منك تعبئة هذا الاستبيان لنتمكن من قياس مدى رضاكم عن الخدمات التي تقدمها
                      الجمعية ولنتمكن من تجويدها وتنويعها كما نأمل منكم تزويدنا بالأفكار والمقترحات
                      التي تساعدنا على تقديم خدمة أفضل.
                    </p>
                    <div className="inv-a4-ref-survey-sub">المبادرات التي تم الاستفادة منها:</div>
                    <table
                      className="inv-a4-ref-table inv-a4-ref-table--medium"
                      style={{ marginBlockEnd: '8px' }}
                    >
                      <thead>
                        <tr>
                          {INV_SURVEY_INITIATIVES.map((init) => (
                            <th key={init}>{init}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        <tr>
                          {INV_SURVEY_INITIATIVES.map((init) => (
                            <td
                              key={init}
                              className="inv-a4-ref-survey-cell"
                              onClick={() => onToggleSurveyInitiative?.(init)}
                            >
                              {handoverData.survey.initiatives.includes(init) ? '✔' : ''}
                            </td>
                          ))}
                        </tr>
                      </tbody>
                    </table>

                    <table className="inv-a4-ref-table inv-a4-ref-table--medium">
                      <thead>
                        <tr>
                          <th style={{ inlineSize: '45%' }}>أسئلة الاستبيان</th>
                          {INV_SURVEY_OPTIONS.map((opt) => (
                            <th key={opt.key} style={{ inlineSize: '11%', fontSize: '11px' }}>
                              {opt.labelAr}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {INV_SURVEY_QUESTIONS.map((q) => {
                          const selected = handoverData.survey.answers[q.key]
                          return (
                            <tr key={q.key}>
                              <td className="inv-a4-ref-survey-q">{q.textAr}</td>
                              {INV_SURVEY_OPTIONS.map((opt) => (
                                <td
                                  key={opt.key}
                                  className="inv-a4-ref-survey-cell"
                                  onClick={() => onSelectSurveyAnswer?.(q.key, opt.key)}
                                >
                                  {selected === opt.key ? '✔' : ''}
                                </td>
                              ))}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="inv-a4-ref-survey-notes">
                    <div className="inv-a4-ref-sig-field">
                      <span>مقترحات لتحسين الخدمة:</span>
                      <input
                        type="text"
                        className="inv-a4-ref-input"
                        value={handoverData.survey.suggestions}
                        onChange={(e) =>
                          onUpdateSurveyText?.('suggestions', toInvEnglishDigits(e.target.value))
                        }
                      />
                    </div>
                    <div className="inv-a4-ref-sig-field">
                      <span>رسالة ترغبون في تقديمها لإدارة الجمعية:</span>
                      <input
                        type="text"
                        className="inv-a4-ref-input"
                        value={handoverData.survey.adminMessage}
                        onChange={(e) =>
                          onUpdateSurveyText?.('adminMessage', toInvEnglishDigits(e.target.value))
                        }
                      />
                    </div>
                    <div className="inv-a4-ref-sig-field">
                      <span>الطريقة التي تصلك بها أخبار وإعلانات الجمعية:</span>
                      <input
                        type="text"
                        className="inv-a4-ref-input"
                        value={handoverData.survey.newsChannel}
                        onChange={(e) =>
                          onUpdateSurveyText?.('newsChannel', toInvEnglishDigits(e.target.value))
                        }
                      />
                    </div>
                    <div className="inv-a4-ref-survey-resp">
                      <div className="inv-a4-ref-sig-field">
                        <span>الاسم /</span>
                        <input
                          type="text"
                          className="inv-a4-ref-input"
                          value={handoverData.survey.respondentName}
                          onChange={(e) =>
                            onUpdateSurveyText?.(
                              'respondentName',
                              toInvEnglishDigits(e.target.value),
                            )
                          }
                        />
                      </div>
                      <div className="inv-a4-ref-sig-field">
                        <span>رقم التواصل /</span>
                        <input
                          type="text"
                          className="inv-a4-ref-input inv-num"
                          value={handoverData.survey.respondentPhone}
                          onChange={(e) =>
                            onUpdateSurveyText?.(
                              'respondentPhone',
                              toInvEnglishDigits(e.target.value),
                            )
                          }
                        />
                      </div>
                    </div>
                  </div>
                </div>
                <DarkGreenFooter />
              </article>
            </>
          ) : null}
        </div>
      </div>
    </div>
  )
}
