import { formatInvNumber, type InvItemDto } from './contracts'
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
} from './officialForms'

function escapeHtml(value: string | null | undefined): string {
  return toInvEnglishDigits(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function collectLocalFontFaceCss(): string {
  if (typeof document === 'undefined' || !document.styleSheets) return ''
  const chunks: string[] = []
  const baseHref = typeof window !== 'undefined' ? window.location.href : ''

  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList
    try {
      rules = sheet.cssRules
    } catch {
      continue
    }
    const sheetBase = sheet.href || baseHref
    for (const rule of Array.from(rules)) {
      if (rule.type === CSSRule.FONT_FACE_RULE) {
        const resolved = rule.cssText.replace(
          /url\((['"]?)([^)'"]+)\1\)/g,
          (_m, _q, rawUrl: string) => {
            if (
              rawUrl.startsWith('data:')
              || rawUrl.startsWith('http://')
              || rawUrl.startsWith('https://')
            ) {
              return `url("${rawUrl}")`
            }
            try {
              return `url("${new URL(rawUrl, sheetBase).href}")`
            } catch {
              return `url("${rawUrl}")`
            }
          },
        )
        chunks.push(resolved)
      }
    }
  }
  return chunks.join('\n')
}

/**
 * Authentic curved wave SVG header matching `inventory_preview.html` & `image_2.png`:
 * - Soft grey-to-white gradient behind the association logo on the top right
 * - Two-tone sweeping emerald/teal curved wave across the top
 */
function buildWaveHeaderHtml(logoUrl: string): string {
  return `
    <header class="a4p-wave-header">
      <svg class="a4p-wave-svg" viewBox="0 0 794 156" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="a4pTopGrey" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#cfd4d8" />
            <stop offset="52%" stop-color="#eef0f2" />
            <stop offset="100%" stop-color="#ffffff" />
          </linearGradient>
          <linearGradient id="a4pWaveDark" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="#005647" />
            <stop offset="100%" stop-color="#006b58" />
          </linearGradient>
          <linearGradient id="a4pWaveLight" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stop-color="#00a583" />
            <stop offset="55%" stop-color="#009a78" />
            <stop offset="100%" stop-color="#00896b" />
          </linearGradient>
        </defs>
        <rect x="0" y="0" width="794" height="156" fill="url(#a4pTopGrey)" />
        <path d="M 245 0 L 315 0 C 448 64, 595 144, 794 130 L 794 135 C 588 158, 434 78, 245 0 Z" fill="url(#a4pWaveDark)" />
        <path d="M 0 0 L 265 0 C 420 74, 576 150, 794 132 L 794 136 C 594 162, 438 106, 272 80 C 166 64, 72 86, 0 132 Z" fill="url(#a4pWaveLight)" />
      </svg>
      <div class="a4p-logo-wrap">
        <img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(INV_OFFICIAL_LETTERHEAD.organizationNameAr)}" />
      </div>
    </header>
  `
}

/**
 * Authentic fixed dark-green footer bar (`#005c4b`) matching `image_2.png`:
 * - Right: Phone 0148480300 & Mobile 0506262888 with crisp white icons
 * - Center: المدينة المنورة طريق الملك عبد العزيز
 * - Left: info@emaratmadina.org & www.emaratmadina.org with crisp white icons
 */
function buildDarkGreenFooterHtml(): string {
  return `
    <footer class="a4p-footer-wrap">
      <div class="a4p-footer-bar">
        <div class="a4p-footer-col a4p-footer-col--right">
          <div class="a4p-footer-line">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M6.62 10.79a15.05 15.05 0 0 0 6.59 6.59l2.2-2.2a1 1 0 0 1 1.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 0 1 1 1V20a1 1 0 0 1-1 1C10.61 21 3 13.39 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.46.57 3.58a1 1 0 0 1-.25 1.01l-2.2 2.2z"/></svg>
            <span class="en-num">${escapeHtml(INV_OFFICIAL_LETTERHEAD.footerPhone)}</span>
          </div>
          <div class="a4p-footer-line">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><line x1="12" y1="18" x2="12.01" y2="18"/></svg>
            <span class="en-num">${escapeHtml(INV_OFFICIAL_LETTERHEAD.footerMobile)}</span>
          </div>
        </div>
        <div class="a4p-footer-col a4p-footer-col--center">
          ${escapeHtml(INV_OFFICIAL_LETTERHEAD.footerAddressAr)}
        </div>
        <div class="a4p-footer-col a4p-footer-col--left">
          <div class="a4p-footer-line">
            <span class="en-num">${escapeHtml(INV_OFFICIAL_LETTERHEAD.footerEmail)}</span>
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 7L2 7"/></svg>
          </div>
          <div class="a4p-footer-line">
            <span class="en-num">${escapeHtml(INV_OFFICIAL_LETTERHEAD.footerWebsite)}</span>
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
          </div>
        </div>
      </div>
    </footer>
  `
}

function buildCommitteeSignaturesHtml(committee: InvCommitteeConfig, compact: boolean): string {
  const membersHtml = committee.members
    .map((m, idx) => `<div><span class="en-num">${idx + 1}</span>- ${escapeHtml(m)}</div>`)
    .join('')
  return `
    <div class="a4p-comm-sigs${compact ? ' is-compact' : ''}">
      <div>
        <div class="a4p-comm-heading">أعضاء لجنة الجرد:</div>
        ${membersHtml}
      </div>
      ${
        committee.chairman
          ? `<div class="a4p-comm-chair"><div class="a4p-comm-heading">رئيس اللجنة</div><div>${escapeHtml(committee.chairman)}</div></div>`
          : ''
      }
    </div>
  `
}

export interface AnnualPrintParams {
  yearNumber: number
  items: InvItemDto[]
  committee?: InvCommitteeConfig
  headers?: InvAnnualTableHeaders
  customTexts?: Record<string, string>
  forceBlank?: boolean
  logoUrl: string
  extraFontCss?: string
}

export function buildAnnual12PrintHtml(params: AnnualPrintParams): string {
  const y = params.yearNumber
  const nextY = y + 1
  const committee = params.committee ?? DEFAULT_INV_COMMITTEE
  const h = params.headers ?? DEFAULT_ANNUAL_TABLE_HEADERS
  const customTexts = params.customTexts ?? {}
  const forceBlank = Boolean(params.forceBlank)
  const getText = (key: string, fallback: string) =>
    customTexts[key] !== undefined && customTexts[key] !== '' ? customTexts[key]! : fallback

  const decisionText = getText(
    'p1_decision',
    toInvEnglishDigits((committee.decisionText || DEFAULT_INV_COMMITTEE.decisionText).replace(/\{YEAR\}/g, String(y))),
  )

  const page1 = `
    <section class="a4p-sheet">
      ${buildWaveHeaderHtml(params.logoUrl)}
      <div class="a4p-body a4p-body--decision">
        <div>
          <h1 class="a4p-title">${escapeHtml(getText('p1_title', 'قرار تشكيل لجنة الجرد السنوي'))}</h1>
          <div class="a4p-greet-right">${escapeHtml(getText('p1_g1', 'الأخوة الكرام /'))}</div>
          <div class="a4p-greet-center">${escapeHtml(getText('p1_g2', 'السلام عليكم ورحمة الله وبركاته ، وبعد:'))}</div>
          <p class="a4p-decision-text">${escapeHtml(decisionText)}</p>
          <table class="a4p-table a4p-table--sparse">
            <thead>
              <tr>
                <th style="width:14%;">م</th>
                <th style="width:54%;">الاسم</th>
                <th style="width:32%;">الصفة</th>
              </tr>
            </thead>
            <tbody>
              ${
                committee.chairman
                  ? `<tr><td><span class="en-num">1</span></td><td style="font-weight:800;">${escapeHtml(committee.chairman)}</td><td>رئيس اللجنة</td></tr>`
                  : ''
              }
              ${committee.members
                .map(
                  (m, idx) =>
                    `<tr><td><span class="en-num">${(committee.chairman ? 2 : 1) + idx}</span></td><td style="font-weight:700;">${escapeHtml(m)}</td><td>عضو لجنة الجرد</td></tr>`,
                )
                .join('')}
            </tbody>
          </table>
        </div>
        ${
          committee.ceo
            ? `<div class="a4p-ceo-wrap"><div class="a4p-ceo-box"><div class="a4p-ceo-title">المسؤول التنفيذي</div><div class="a4p-ceo-name">${escapeHtml(committee.ceo)}</div></div></div>`
            : '<div></div>'
        }
      </div>
      ${buildDarkGreenFooterHtml()}
    </section>
  `

  const categoryPages = INV_ANNUAL_SECTIONS.filter((s) => s.categoryCode !== 'assets')
    .map((sec) => {
      const secItems = params.items
        .filter((it) => normalizeInvCategoryCode(it.categoryCode) === sec.categoryCode)
        .map(computeAnnualItemRow)
      const title = getText(`cat_title_${sec.categoryCode}`, `${sec.fullTitleAr} ${y}م`)
      const density = secItems.length > 14 ? 'dense' : secItems.length > 6 ? 'medium' : 'sparse'

      const rowsPage1 = secItems.length > 0
        ? secItems
            .map(
              (v) => `
              <tr>
                <td style="font-weight:700;">${escapeHtml(v.nameAr)}</td>
                <td><span class="en-num">${forceBlank ? '' : formatInvNumber(v.opening)}</span></td>
                <td><span class="en-num">${forceBlank ? '' : formatInvNumber(v.supplied)}</span></td>
                <td style="font-weight:800;"><span class="en-num">${forceBlank ? '' : formatInvNumber(v.total)}</span></td>
              </tr>`,
            )
            .join('')
        : `<tr><td colspan="4" style="color:#64748b;">لا توجد أصناف مسجلة في هذا القسم</td></tr>`

      const rowsPage2 = secItems.length > 0
        ? secItems
            .map(
              (v) => `
              <tr>
                <td style="font-weight:700;">${escapeHtml(v.nameAr)}</td>
                <td><span class="en-num">${forceBlank ? '' : formatInvNumber(v.total)}</span></td>
                <td><span class="en-num">${forceBlank ? '' : formatInvNumber(v.dispensed)}</span></td>
                <td><span class="en-num">${forceBlank ? '' : formatInvNumber(v.deficit)}</span></td>
                <td><span class="en-num">${forceBlank ? '' : formatInvNumber(v.surplus)}</span></td>
                <td style="font-weight:800;"><span class="en-num">${forceBlank ? '' : formatInvNumber(v.carry)}</span></td>
              </tr>`,
            )
            .join('')
        : `<tr><td colspan="6" style="color:#64748b;">لا توجد أصناف مسجلة في هذا القسم</td></tr>`

      return `
        <section class="a4p-sheet a4p-break">
          ${buildWaveHeaderHtml(params.logoUrl)}
          <div class="a4p-body">
            <div>
              <h1 class="a4p-title">${escapeHtml(title)}</h1>
              <table class="a4p-table a4p-table--${density}">
                <thead>
                  <tr>
                    <th style="width:44%;">${escapeHtml(h.item)}</th>
                    <th style="width:18%;">${escapeHtml(h.opening)}</th>
                    <th style="width:20%;">${escapeHtml(h.inQty)}</th>
                    <th style="width:18%;">${escapeHtml(h.total)}</th>
                  </tr>
                </thead>
                <tbody>${rowsPage1}</tbody>
              </table>
            </div>
            ${buildCommitteeSignaturesHtml(committee, secItems.length > 12)}
          </div>
          ${buildDarkGreenFooterHtml()}
        </section>
        <section class="a4p-sheet a4p-break">
          ${buildWaveHeaderHtml(params.logoUrl)}
          <div class="a4p-body">
            <div>
              <h1 class="a4p-title">${escapeHtml(title)}</h1>
              <table class="a4p-table a4p-table--${density}">
                <thead>
                  <tr>
                    <th rowspan="2" style="width:34%;">${escapeHtml(h.item)}</th>
                    <th rowspan="2" style="width:12%;">${escapeHtml(h.total)}</th>
                    <th rowspan="2" style="width:16%;">${escapeHtml(h.outQty)}</th>
                    <th colspan="2" style="width:18%;">${escapeHtml(h.diff)}</th>
                    <th rowspan="2" style="width:20%;">${escapeHtml(h.carry)} <span class="en-num">${nextY}</span>م</th>
                  </tr>
                  <tr>
                    <th>${escapeHtml(h.deficit)}</th>
                    <th>${escapeHtml(h.surplus)}</th>
                  </tr>
                </thead>
                <tbody>${rowsPage2}</tbody>
              </table>
            </div>
            ${buildCommitteeSignaturesHtml(committee, secItems.length > 12)}
          </div>
          ${buildDarkGreenFooterHtml()}
        </section>
      `
    })
    .join('')

  const assetItems = params.items
    .filter((it) => normalizeInvCategoryCode(it.categoryCode) === 'assets')
    .map(computeAnnualItemRow)

  const page12 = `
    <section class="a4p-sheet a4p-break">
      ${buildWaveHeaderHtml(params.logoUrl)}
      <div class="a4p-body">
        <div>
          <h1 class="a4p-title">${escapeHtml(getText('cat_title_assets', 'استمارة جرد موجودات الجمعية'))}</h1>
          <table class="a4p-table a4p-table--dense">
            <thead>
              <tr>
                <th style="width:52%;">${escapeHtml(h.item)}</th>
                <th style="width:12%;">${escapeHtml(h.astQty)}</th>
                <th style="width:16%;">${escapeHtml(h.astCond)}</th>
                <th style="width:20%;">${escapeHtml(h.astLoc)}</th>
              </tr>
            </thead>
            <tbody>
              ${
                assetItems.length > 0
                  ? assetItems
                      .map(
                        (v) => `
                        <tr>
                          <td style="font-weight:700;">${escapeHtml(v.nameAr)}</td>
                          <td style="font-weight:800;"><span class="en-num">${forceBlank ? '' : formatInvNumber(v.opening)}</span></td>
                          <td>${forceBlank ? '' : escapeHtml(v.condition)}</td>
                          <td>${forceBlank ? '' : escapeHtml(v.location)}</td>
                        </tr>`,
                      )
                      .join('')
                  : `<tr><td colspan="4" style="color:#64748b;">لا توجد موجودات مسجلة في هذه السنة</td></tr>`
              }
            </tbody>
          </table>
        </div>
        ${buildCommitteeSignaturesHtml(committee, true)}
      </div>
      ${buildDarkGreenFooterHtml()}
    </section>
  `

  return wrapStandalonePrintHtml(
    `الجرد السنوي الكامل ${y}${forceBlank ? ' (فارغ)' : ''}`,
    page1 + categoryPages + page12,
    params.extraFontCss ?? collectLocalFontFaceCss(),
  )
}

export interface HandoverPrintParams {
  doc: InvHandoverDocumentData
  forceBlank?: boolean
  logoUrl: string
  extraFontCss?: string
}

export function buildHandover2PagesPrintHtml(params: HandoverPrintParams): string {
  const { doc } = params
  const forceBlank = Boolean(params.forceBlank)
  const banner = formatHandoverMosqueBanner(doc.mosqueBannerTemplate, doc.mosque, doc.district, forceBlank)

  let tableHtml: string
  if (doc.layoutType === 'mnt_dual') {
    tableHtml = `
      <table class="a4p-table a4p-table--dense">
        <thead>
          <tr>
            <th style="width:6%;">ت</th>
            <th style="width:28%;">أدوات الكهرباء</th>
            <th style="width:9%;">الكمية</th>
            <th style="width:28%;">أدوات السباكة</th>
            <th style="width:9%;">الكمية</th>
            <th style="width:20%;">ملاحظات</th>
          </tr>
        </thead>
        <tbody>
          ${doc.dualRows
            .map(
              (r, idx) => `
              <tr>
                <td><span class="en-num">${idx + 1}</span></td>
                <td style="font-weight:700;">${escapeHtml(r.elec)}</td>
                <td style="font-weight:800;"><span class="en-num">${forceBlank ? '' : escapeHtml(r.elecQty)}</span></td>
                <td style="font-weight:700;">${escapeHtml(r.plumb)}</td>
                <td style="font-weight:800;"><span class="en-num">${forceBlank ? '' : escapeHtml(r.plumbQty)}</span></td>
                <td>${forceBlank ? '' : escapeHtml(r.note)}</td>
              </tr>`,
            )
            .join('')}
        </tbody>
      </table>
    `
  } else {
    const density = doc.standardRows.length > 7 ? 'medium' : 'sparse'
    tableHtml = `
      <table class="a4p-table a4p-table--${density}">
        <thead>
          <tr>
            <th style="width:9%;">ت</th>
            <th style="width:53%;">الصنف</th>
            <th style="width:16%;">الكمية</th>
            <th style="width:22%;">ملاحظات</th>
          </tr>
        </thead>
        <tbody>
          ${doc.standardRows
            .map(
              (r, idx) => `
              <tr>
                <td><span class="en-num">${idx + 1}</span></td>
                <td style="font-weight:700;">${escapeHtml(r.item)}</td>
                <td style="font-weight:800;"><span class="en-num">${forceBlank ? '' : escapeHtml(r.qty)}</span></td>
                <td>${forceBlank ? '' : escapeHtml(r.note)}</td>
              </tr>`,
            )
            .join('')}
        </tbody>
      </table>
    `
  }

  const receiverSignatureBlock =
    !forceBlank && doc.esign.hasElectronicSignature && doc.esign.signatureData
      ? `<div class="a4p-esign-inline">
           <span class="a4p-esign-badge">✓ موقّع إلكترونياً</span>
           <img src="${escapeHtml(doc.esign.signatureData)}" alt="توقيع الإمام" class="a4p-esign-img" />
           ${
             doc.esign.signedAtFormatted
               ? `<span class="a4p-esign-time en-num">(${escapeHtml(doc.esign.signedAtFormatted)})</span>`
               : ''
           }
         </div>`
      : `<span>................................</span>`

  const page1 = `
    <section class="a4p-sheet">
      ${buildWaveHeaderHtml(params.logoUrl)}
      <div class="a4p-body a4p-body--handover">
        <div>
          <h1 class="a4p-title">${escapeHtml(doc.title)}</h1>
          <div class="a4p-mosque-banner">${escapeHtml(banner)}</div>
          <p class="a4p-handover-intro">${escapeHtml(doc.intro)}</p>
          ${tableHtml}
        </div>
        <div class="a4p-sig-card">
          <div class="a4p-sig-grid">
            <div>
              <div class="a4p-sig-title">${escapeHtml(doc.delivererTitle)}</div>
              <div>الاسم / <strong>${forceBlank ? '................................' : escapeHtml(doc.deliverer || '................................')}</strong></div>
              <div>التوقيع / ................................</div>
              <div>التاريخ / <strong class="en-num">${forceBlank ? `${doc.yearNumber} /    /   ` : escapeHtml(doc.date || `${doc.yearNumber} /    /   `)}</strong></div>
            </div>
            <div>
              <div class="a4p-sig-title">${escapeHtml(doc.receiverTitle)}</div>
              <div>الاسم / <strong>${forceBlank ? '................................' : escapeHtml(doc.receiver || '................................')}</strong></div>
              <div class="a4p-sig-line-row">التوقيع / ${receiverSignatureBlock}</div>
              <div>الجوال / <strong class="en-num">${forceBlank ? '............................' : escapeHtml(doc.mobile || '............................')}</strong></div>
              <div>الهوية / <strong class="en-num">${forceBlank ? '............................' : escapeHtml(doc.idNum || '............................')}</strong></div>
            </div>
          </div>
          <div class="a4p-reg-line">
            رقم التسجيل في القاعدة: <strong class="en-num">${forceBlank ? '................' : escapeHtml(doc.regNum || '................')}</strong>
          </div>
        </div>
      </div>
      ${buildDarkGreenFooterHtml()}
    </section>
  `

  const page2 = `
    <section class="a4p-sheet a4p-break">
      ${buildWaveHeaderHtml(params.logoUrl)}
      <div class="a4p-body a4p-body--handover">
        <div>
          <h1 class="a4p-title">استبانة تقويم مدى رضى المستفيدين</h1>
          <p class="a4p-survey-intro">
            نأمل منك تعبئة هذا الاستبيان لنتمكن من قياس مدى رضاكم عن الخدمات التي تقدمها الجمعية ولنتمكن من تجويدها وتنويعها كما نأمل منكم تزويدنا بالأفكار والمقترحات التي تساعدنا على تقديم خدمة أفضل.
          </p>
          <div class="a4p-survey-sub">المبادرات التي تم الاستفادة منها:</div>
          <table class="a4p-table a4p-table--medium" style="margin-bottom:8px;">
            <thead>
              <tr>${INV_SURVEY_INITIATIVES.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr>
            </thead>
            <tbody>
              <tr>${INV_SURVEY_INITIATIVES.map(
                (c) => `<td class="a4p-check-cell">${!forceBlank && doc.survey.initiatives.includes(c) ? '✔' : ''}</td>`,
              ).join('')}</tr>
            </tbody>
          </table>
          <table class="a4p-table a4p-table--medium">
            <thead>
              <tr>
                <th style="width:45%;">أسئلة الاستبيان</th>
                ${INV_SURVEY_OPTIONS.map((o) => `<th style="width:11%; font-size:10.5px;">${escapeHtml(o.labelAr)}</th>`).join('')}
              </tr>
            </thead>
            <tbody>
              ${INV_SURVEY_QUESTIONS.map((q) => {
                const sel = doc.survey.answers[q.key]
                return `
                  <tr>
                    <td style="text-align:right; padding:5px 8px; font-weight:700; font-size:11.5px;">${escapeHtml(q.textAr)}</td>
                    ${INV_SURVEY_OPTIONS.map(
                      (o) => `<td class="a4p-check-cell">${!forceBlank && sel === o.key ? '✔' : ''}</td>`,
                    ).join('')}
                  </tr>
                `
              }).join('')}
            </tbody>
          </table>
        </div>
        <div class="a4p-survey-notes">
          <div>مقترحات لتحسين الخدمة: <strong>${forceBlank ? '................................................................' : escapeHtml(doc.survey.suggestions || '................................................................')}</strong></div>
          <div>رسالة ترغبون في تقديمها لإدارة الجمعية: <strong>${forceBlank ? '........................................................' : escapeHtml(doc.survey.adminMessage || '........................................................')}</strong></div>
          <div>الطريقة التي تصلك بها أخبار وإعلانات الجمعية: <strong>${forceBlank ? '....................................................' : escapeHtml(doc.survey.newsChannel || '....................................................')}</strong></div>
          <div class="a4p-survey-resp">
            <span>الاسم / <strong>${forceBlank ? '................................' : escapeHtml(doc.survey.respondentName || '................................')}</strong></span>
            <span>رقم التواصل / <strong class="en-num">${forceBlank ? '........................' : escapeHtml(doc.survey.respondentPhone || '........................')}</strong></span>
          </div>
        </div>
      </div>
      ${buildDarkGreenFooterHtml()}
    </section>
  `

  return wrapStandalonePrintHtml(
    `${doc.title}${doc.operationCode ? ` — ${doc.operationCode}` : ''}`,
    page1 + page2,
    params.extraFontCss ?? collectLocalFontFaceCss(),
  )
}

function wrapStandalonePrintHtml(title: string, bodySheetsHtml: string, fontCss: string): string {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${escapeHtml(title)}</title>
  <style>
    ${fontCss}
    @page {
      size: A4 portrait;
      margin: 0;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #000000;
      font-family: 'IBM Plex Sans Arabic', Tahoma, Arial, sans-serif;
      direction: rtl;
    }
    .en-num {
      font-family: 'Segoe UI', Arial, sans-serif;
      font-variant-numeric: tabular-nums;
      direction: ltr;
      unicode-bidi: isolate;
      display: inline-block;
    }
    .a4p-sheet {
      width: 210mm;
      height: 297mm;
      background: #ffffff;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
      position: relative;
    }
    .a4p-break {
      page-break-before: always;
      break-before: page;
    }
    .a4p-wave-header {
      position: relative;
      width: 100%;
      height: 41mm;
      flex-shrink: 0;
      overflow: hidden;
    }
    .a4p-wave-svg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      display: block;
    }
    .a4p-logo-wrap {
      position: absolute;
      top: 4mm;
      right: 11mm;
      height: 28mm;
      display: flex;
      align-items: center;
      z-index: 2;
    }
    .a4p-logo-wrap img {
      height: 100%;
      width: auto;
      object-fit: contain;
      display: block;
      mix-blend-mode: multiply;
    }
    .a4p-body {
      flex: 1;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: 4mm 11mm 3mm;
      overflow: hidden;
    }
    .a4p-body--decision {
      padding: 6mm 13mm 4mm;
    }
    .a4p-body--handover {
      padding: 3mm 10mm 3mm;
    }
    .a4p-title {
      text-align: center;
      font-size: 18px;
      font-weight: 900;
      color: #000000;
      border-bottom: 2px solid #065f46;
      padding-bottom: 7px;
      margin: 0 0 10px 0;
    }
    .a4p-greet-right { font-size: 16px; font-weight: 800; margin: 16px 0 8px; }
    .a4p-greet-center { font-size: 16px; font-weight: 800; text-align: center; margin-bottom: 18px; }
    .a4p-decision-text { font-size: 16px; font-weight: 700; line-height: 2; text-align: justify; margin: 0 0 20px; }
    .a4p-mosque-banner {
      text-align: center;
      font-size: 13.5px;
      font-weight: 800;
      color: #065f46;
      background: #ecfdf5;
      border: 1.5px solid #a7f3d0;
      border-radius: 8px;
      padding: 5px 10px;
      margin-bottom: 6px;
    }
    .a4p-handover-intro {
      margin: 0 0 8px;
      font-size: 12.5px;
      line-height: 1.75;
      text-align: justify;
      font-weight: 600;
    }
    .a4p-table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
      color: #000000;
    }
    .a4p-table th, .a4p-table td {
      border: 1.15px solid #111111;
      text-align: center;
      vertical-align: middle;
      word-wrap: break-word;
    }
    .a4p-table th {
      background: #eefaf3;
      font-weight: 800;
      color: #000000;
    }
    .a4p-table--sparse th { padding: 9px 6px; font-size: 13.5px; }
    .a4p-table--sparse td { padding: 9px 6px; font-size: 13px; }
    .a4p-table--medium th { padding: 6.5px 5px; font-size: 12.5px; }
    .a4p-table--medium td { padding: 6px 5px; font-size: 12px; }
    .a4p-table--dense th { padding: 4px 4px; font-size: 10.8px; }
    .a4p-table--dense td { padding: 3.5px 4px; font-size: 10.4px; line-height: 1.28; }
    .a4p-ceo-wrap { display: flex; justify-content: flex-end; }
    .a4p-ceo-box { text-align: center; min-width: 200px; font-size: 15px; }
    .a4p-ceo-title { font-weight: 900; color: #065f46; }
    .a4p-ceo-name { font-weight: 800; margin-top: 2px; }
    .a4p-comm-sigs {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      padding-top: 10px;
      border-top: 1px solid #e2e8f0;
      font-size: 12.5px;
      line-height: 1.7;
    }
    .a4p-comm-sigs.is-compact { padding-top: 7px; font-size: 11px; line-height: 1.55; }
    .a4p-comm-heading { font-weight: 900; }
    .a4p-comm-chair { text-align: center; min-width: 170px; }
    .a4p-sig-card {
      border: 1.5px solid #cbd5e1;
      border-radius: 10px;
      padding: 9px 16px;
      background: #f8fafc;
      font-size: 12px;
      line-height: 1.85;
    }
    .a4p-sig-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
    .a4p-sig-title { font-weight: 800; color: #065f46; }
    .a4p-sig-line-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .a4p-esign-inline { display: inline-flex; align-items: center; gap: 6px; }
    .a4p-esign-badge {
      background: #ecfdf5;
      color: #065f46;
      border: 1px solid #6ee7b7;
      border-radius: 999px;
      padding: 1px 7px;
      font-size: 9.5px;
      font-weight: 800;
    }
    .a4p-esign-img { max-height: 40px; max-width: 130px; object-fit: contain; display: inline-block; }
    .a4p-esign-time { font-size: 9.5px; color: #065f46; font-weight: 800; }
    .a4p-reg-line { margin-top: 4px; text-align: center; font-size: 11.5px; font-weight: 800; color: #334155; }
    .a4p-survey-intro { font-size: 12px; line-height: 1.65; text-align: center; font-weight: 600; margin: 0 0 7px; }
    .a4p-survey-sub { font-size: 12px; font-weight: 800; margin-bottom: 4px; }
    .a4p-check-cell { height: 24px; font-weight: 900; font-size: 14px; color: #065f46; }
    .a4p-survey-notes { font-size: 12px; line-height: 1.9; font-weight: 700; }
    .a4p-survey-resp { display: flex; justify-content: space-between; margin-top: 4px; }
    .a4p-footer-wrap {
      padding: 0 8mm 5mm;
      flex-shrink: 0;
    }
    .a4p-footer-bar {
      background: #005c4b;
      color: #d8f3ec;
      height: 15mm;
      padding: 0 8mm;
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      font-size: 10.5px;
      font-weight: 700;
    }
    .a4p-footer-col { display: flex; flex-direction: column; gap: 3px; }
    .a4p-footer-col--right { align-items: flex-start; }
    .a4p-footer-col--center { text-align: center; font-size: 11.5px; font-weight: 800; color: #ffffff; }
    .a4p-footer-col--left { align-items: flex-end; }
    .a4p-footer-line { display: inline-flex; align-items: center; gap: 6px; color: #e2f7f1; }
  </style>
</head>
<body>${bodySheetsHtml}</body>
</html>`
}

/**
 * Opens an isolated hidden iframe with the standalone A4 HTML document and triggers native browser print / Save-as-PDF.
 */
export async function printStandaloneHtmlDocument(html: string): Promise<void> {
  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.setAttribute('title', 'طباعة الاستمارة الرسمية A4')
  iframe.style.position = 'fixed'
  iframe.style.inlineSize = '0'
  iframe.style.blockSize = '0'
  iframe.style.border = '0'
  iframe.style.visibility = 'hidden'
  document.body.appendChild(iframe)

  const cleanup = () => {
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe)
  }

  const win = iframe.contentWindow
  const doc = win?.document
  if (!win || !doc) {
    cleanup()
    throw new Error('تعذّر تهيئة إطار الطباعة. يرجى المحاولة مجدداً.')
  }

  doc.open()
  doc.write(html)
  doc.close()

  const images = Array.from(doc.images)
  await Promise.all(
    images.map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            img.onload = () => resolve()
            img.onerror = () => resolve()
            window.setTimeout(resolve, 1500)
          }),
    ),
  )

  if (doc.fonts?.ready) {
    await Promise.race([
      doc.fonts.ready,
      new Promise<void>((resolve) => window.setTimeout(resolve, 1200)),
    ])
  }

  let cleaned = false
  const safeCleanup = () => {
    if (cleaned) return
    cleaned = true
    cleanup()
  }
  win.addEventListener('afterprint', safeCleanup, { once: true })
  window.setTimeout(safeCleanup, 60_000)

  win.focus()
  win.print()
}
