// Modular official report templates (HTML for A4 PDF + structured worksheets for RTL .xlsx)
// separated from data loading so institutional templates can be refined independently later.
import type { ProjectDefectRecord } from '../../../shared/defects.ts'
import type { AttachmentRecord, ObservationRecord, ObservationStatus, VisitRecord } from '../../../shared/field.ts'
import type {
  FormFieldDefinition,
  FormFieldValue,
  FormSubmissionRecord,
  FormSubmissionStatus,
  InspectionItemStatus,
  ProjectFormCustomization,
  ProjectFormsCatalogResponse,
} from '../../../shared/forms.ts'
import type { ProjectRecord } from '../../../shared/projects.ts'
import type {
  CostKind,
  CostVerificationStatus,
  CurrencyCostSummary,
  MeasurementMethod,
  MeasurementRecord,
  MeasurementUnit,
  ProjectCostsResponse,
  QuantityItemRecord,
} from '../../../shared/quantities.ts'
import {
  escapeHtml,
  formatSaudiDateTimeServer,
  wrapOfficialHtmlDocument,
  type EmbeddedSignatureBox,
} from './pdfRenderer.ts'
import type { XlsxRow, XlsxSheet, XlsxStyleId } from './xlsxBuilder.ts'

export interface EmbeddedPhoto {
  attachment: AttachmentRecord
  dataUri: string | null // null if binary missing
}

const projectKindLabels: Record<ProjectRecord['type'], string> = {
  independent: 'مشروع مستقل',
  shared: 'مشروع مشترك',
}

const projectStatusLabels: Record<string, string> = {
  planned: 'مخطط',
  active: 'قيد التنفيذ',
  on_hold: 'معلق',
  completed: 'مكتمل',
  archived: 'مؤرشف',
}

const obsStatusLabels: Record<ObservationStatus, string> = {
  open: 'مفتوحة',
  in_progress: 'قيد المعالجة',
  resolved: 'مغلقة / منجزة',
}

const inspectionLabels: Record<InspectionItemStatus, string> = {
  unchecked: 'غير مفحوص',
  done: 'منفذ ومطابق',
  needs_fix: 'يحتاج معالجة',
  not_applicable: 'غير منطبق',
}

const subStatusLabels: Record<FormSubmissionStatus, string> = {
  draft: 'مسودة — غير معتمدة',
  completed: 'معتمدة ومقفولة',
}

const methodLabels: Record<MeasurementMethod, string> = {
  area: 'مساحة',
  volume: 'حجم',
  length: 'طول خطي',
  count: 'عدد مباشر',
}

const unitShort: Record<MeasurementUnit, string> = {
  m: 'م',
  m2: 'م²',
  m3: 'م³',
  item: 'وحدة',
}

const costKindLabels: Record<CostKind, string> = {
  estimated: 'تقديرية',
  actual: 'فعلية',
}

const verifyLabels: Record<CostVerificationStatus, string> = {
  pending: 'قيد المراجعة',
  verified: 'تم التحقق',
  approved: 'معتمد',
}

function projectBaseMeta(project: ProjectRecord) {
  return {
    mosqueName: project.mosqueName,
    projectName: project.name,
    projectId: project.id,
    projectKindLabel: projectKindLabels[project.type] ?? project.type,
    projectStatusLabel: projectStatusLabels[project.status ?? 'active'] ?? project.status ?? 'نشط',
    supervisorsText: project.supervisors.map((s) => s.name).join('، ') || '—',
  }
}

function formatNumDisplay(val: string | number | null | undefined): string {
  if (val === null || val === undefined || val === '') return 'لم يُحدد'
  const num = typeof val === 'number' ? val : Number(val)
  if (!Number.isFinite(num)) return String(val)
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 }).format(num)
}

function toSafeNumberOrNull(val: string | number | null | undefined): number | null {
  if (val === null || val === undefined || val === '') return null
  const num = typeof val === 'number' ? val : Number(val)
  return Number.isFinite(num) ? num : null
}

function formatMoney(val: string | null | undefined, currency: string): string {
  if (val === null || val === undefined || val === '') return 'لم يُحدد'
  const num = Number(val)
  if (!Number.isFinite(num)) return 'لم يُحدد'
  const formatted = new Intl.NumberFormat('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(num)
  return `${formatted} ${currency}`
}

function computeVarianceSummary(summary: CurrencyCostSummary): {
  statusLabel: string
  varianceText: string
  badgeClass: string
  xlsxStyle: XlsxStyleId
} {
  const totalUnknown = summary.estimated.unknownCount + summary.actual.unknownCount
  if (summary.estimated.itemCount === 0 && summary.actual.itemCount === 0) {
    return { statusLabel: 'لا توجد بنود تكلفة', varianceText: '—', badgeClass: 'badge-na', xlsxStyle: 0 }
  }
  if (totalUnknown > 0) {
    return {
      statusLabel: `غير مكتمل (توجد ${totalUnknown} بنود غير مسعّرة)`,
      varianceText: 'لم يُحدد',
      badgeClass: 'badge-unknown',
      xlsxStyle: 7,
    }
  }
  if (summary.estimated.total === null || summary.actual.total === null) {
    return {
      statusLabel: 'بانتظار تسجيل التقديري والفعلي للمقارنة',
      varianceText: 'غير محسوم',
      badgeClass: 'badge-na',
      xlsxStyle: 0,
    }
  }
  const est = Number(summary.estimated.total)
  const act = Number(summary.actual.total)
  const diff = Math.round((act - est) * 100) / 100
  if (diff < 0) {
    return {
      statusLabel: 'وفر عن التقديري',
      varianceText: formatMoney(String(Math.abs(diff)), summary.currency),
      badgeClass: 'badge-done',
      xlsxStyle: 5,
    }
  }
  if (diff > 0) {
    return {
      statusLabel: 'زيادة عن التقديري',
      varianceText: formatMoney(String(diff), summary.currency),
      badgeClass: 'badge-fix',
      xlsxStyle: 6,
    }
  }
  return {
    statusLabel: 'مطابق للتقديري',
    varianceText: `0 ${summary.currency}`,
    badgeClass: 'badge-done',
    xlsxStyle: 5,
  }
}

function formatFieldValueText(field: FormFieldDefinition, value: FormFieldValue | undefined): {
  text: string
  badgeClass?: string
  xlsxStyle?: XlsxStyleId
} {
  if (field.type === 'status') {
    const code = (typeof value === 'string' && value in inspectionLabels ? value : 'unchecked') as InspectionItemStatus
    const badgeClass =
      code === 'done'
        ? 'badge-done'
        : code === 'needs_fix'
          ? 'badge-fix'
          : code === 'not_applicable'
            ? 'badge-na'
            : 'badge-unchecked'
    const xlsxStyle: XlsxStyleId = code === 'done' ? 5 : code === 'needs_fix' ? 6 : 0
    return { text: inspectionLabels[code], badgeClass, xlsxStyle }
  }
  if (value === null || value === undefined || value === '') {
    return { text: '—' }
  }
  if (field.type === 'boolean') {
    return { text: value === true ? 'نعم' : 'لا' }
  }
  if (field.type === 'number') {
    return { text: `${formatNumDisplay(value as number | string)}${field.unit ? ` ${field.unit}` : ''}` }
  }
  return { text: String(value) }
}

interface LinkedPhotoRef {
  photo: EmbeddedPhoto
  anchorId: string
  photoNumber: number
  label?: string
}

function renderPhotoLinksHtml(refs: readonly LinkedPhotoRef[]): string {
  if (refs.length === 0) return '—'
  return `<div class="pdf-photo-links">${refs
    .map(
      (r) =>
        `<a class="pdf-photo-link" href="#${escapeHtml(r.anchorId)}">${escapeHtml(r.label ?? `عرض الصورة ${r.photoNumber}`)}</a>`,
    )
    .join('')}</div>`
}

function renderPhotoCardHtml(
  photo: EmbeddedPhoto,
  title: string,
  anchor?: { anchorId: string; photoNumber: number },
): string {
  const att = photo.attachment
  const idAttr = anchor ? ` id="${escapeHtml(anchor.anchorId)}"` : ''
  const numBadge = anchor ? `<span class="photo-anchor-badge">صورة ${anchor.photoNumber}</span>` : ''
  const imgHtml = photo.dataUri
    ? `<img src="${photo.dataUri}" alt="${escapeHtml(title)}" />`
    : `<div class="note-box">تعذّر قراءة ملف الصورة المحفوظ.</div>`
  return `<div class="photo-card"${idAttr}>
    ${imgHtml}
    <div class="photo-caption">${numBadge}${escapeHtml(title)}</div>
    <div class="photo-meta">
      ${att.originalFilename ? `${escapeHtml(att.originalFilename)} · ` : ''}
      بواسطة: ${escapeHtml(att.createdByName)} · ${escapeHtml(formatSaudiDateTimeServer(att.createdAt))}
    </div>
  </div>`
}

function xlsxBannerRows(title: string, subtitle: string, colCount: number): XlsxRow[] {
  const mergeAcross = Math.max(0, colCount - 1)
  return [
    {
      height: 28,
      mergeAcross,
      cells: [{ value: `جمعية عمارة بيوت الله — ${title}`, style: 1 }],
    },
    {
      height: 22,
      mergeAcross,
      cells: [{ value: subtitle, style: 2 }],
    },
  ]
}

// =========================================================================
// 1. Individual Engineering Form Report (PDF + Excel)
// =========================================================================
export interface FormSubmissionReportInput {
  project: ProjectRecord
  submission: FormSubmissionRecord
  customization: ProjectFormCustomization | null
  photos: Map<string, EmbeddedPhoto>
  embeddedSignatures?: EmbeddedSignatureBox[]
  generatedByName: string
  generatedAtIso: string
}

export function buildFormSubmissionPdfHtml(input: FormSubmissionReportInput): string {
  const { project, submission, customization, photos } = input
  const hiddenSections = new Set(customization?.hiddenSectionKeys ?? [])
  const labelOverrides = customization?.fieldLabelOverrides ?? {}
  const customFields = customization?.customFields ?? []
  const orderList = customization?.sectionOrder ?? []
  const orderIdx = new Map<string, number>()
  orderList.forEach((k, i) => orderIdx.set(k, i))

  const orderedSections = [...submission.schemaSnapshot.sections].sort((a, b) => {
    const ia = orderIdx.has(a.key) ? orderIdx.get(a.key)! : Number.MAX_SAFE_INTEGER
    const ib = orderIdx.has(b.key) ? orderIdx.get(b.key)! : Number.MAX_SAFE_INTEGER
    return ia - ib
  })

  let doneCount = 0
  let fixCount = 0
  let naCount = 0
  let uncheckedCount = 0

  const sectionsHtmlParts: string[] = []
  const organizedPhotosHtmlParts: string[] = []
  let photoSeq = 0

  for (const sec of orderedSections) {
    const isHidden = hiddenSections.has(sec.key)
    const instances = submission.payload.contexts[sec.key] ?? [
      { contextKey: 'default', label: sec.title, values: {} },
    ]
    const hasAnyValue = instances.some((inst) =>
      Object.values(inst.values).some((v) => v !== null && v !== undefined && v !== '' && v !== 'unchecked'),
    )
    if (isHidden && !hasAnyValue) continue

    const mergedFields: FormFieldDefinition[] = [
      ...sec.fields,
      ...customFields
        .filter((cf) => cf.sectionKey === sec.key && !sec.fields.some((f) => f.key === cf.key))
        .map((cf) => ({ key: cf.key, label: cf.label, type: cf.type, unit: cf.unit })),
    ].map((f) => ({
      ...f,
      label: labelOverrides[f.key]?.trim() || f.label,
    }))

    const ctxBlocks: string[] = []
    for (const inst of instances) {
      const rowsHtml: string[] = []
      for (const field of mergedFields) {
        const val = inst.values[field.key]
        if (field.type === 'status') {
          if (val === 'done') doneCount += 1
          else if (val === 'needs_fix') fixCount += 1
          else if (val === 'not_applicable') naCount += 1
          else uncheckedCount += 1
        }
        const formatted = formatFieldValueText(field, val)
        const fieldPhotos = submission.attachments
          .filter(
            (a) =>
              a.scopeType === 'form_field'
              && a.formContextKey === inst.contextKey
              && a.formFieldKey === field.key,
          )
          .map((a) => photos.get(a.id))
          .filter((p): p is EmbeddedPhoto => Boolean(p))

        const linkedFieldPhotos: LinkedPhotoRef[] = fieldPhotos.map((p) => {
          photoSeq += 1
          const isAfter = p.attachment.photoRole === 'after'
          return {
            photo: p,
            anchorId: `form-photo-${photoSeq}`,
            photoNumber: photoSeq,
            label: isAfter ? `بعد (صورة ${photoSeq})` : `عرض الصورة ${photoSeq}`,
          }
        })

        if (linkedFieldPhotos.length > 0) {
          const beforeList = linkedFieldPhotos.filter((p) => p.photo.attachment.photoRole !== 'after')
          const afterList = linkedFieldPhotos.filter((p) => p.photo.attachment.photoRole === 'after')
          const titleLine = `${escapeHtml(sec.title)}${sec.repeatable ? ` — ${escapeHtml(inst.label)}` : ''} · البند: ${escapeHtml(field.label)}`
          if (beforeList.length > 0 && afterList.length > 0) {
            organizedPhotosHtmlParts.push(
              `<div class="photo-group"><div class="sub-title">${titleLine} (مقارنة قبل / بعد)</div>`
                + `<div class="before-after-grid">`
                + `<div class="before-after-col"><span class="before-after-tag before-after-tag--before">قبل الإصلاح</span>${beforeList
                  .map((r) => renderPhotoCardHtml(r.photo, `قبل — ${field.label}`, r))
                  .join('')}</div>`
                + `<div class="before-after-col"><span class="before-after-tag before-after-tag--after">بعد الإصلاح</span>${afterList
                  .map((r) => renderPhotoCardHtml(r.photo, `بعد — ${field.label}`, r))
                  .join('')}</div>`
                + `</div></div>`,
            )
          } else {
            organizedPhotosHtmlParts.push(
              `<div class="photo-group"><div class="sub-title">${titleLine}</div>`
                + `<div class="photo-grid">${linkedFieldPhotos
                  .map((r) =>
                    renderPhotoCardHtml(r.photo, `${field.label}${sec.repeatable ? ` (${inst.label})` : ''}`, r),
                  )
                  .join('')}</div></div>`,
            )
          }
        }

        const valCell = formatted.badgeClass
          ? `<span class="badge ${formatted.badgeClass}">${escapeHtml(formatted.text)}</span>`
          : escapeHtml(formatted.text)
        rowsHtml.push(
          `<tr>
            <td style="width:42%"><strong>${escapeHtml(field.label)}</strong></td>
            <td style="width:36%">${valCell}</td>
            <td style="width:22%">${renderPhotoLinksHtml(linkedFieldPhotos)}</td>
          </tr>`,
        )
      }

      const ctxTitle = sec.repeatable
        ? `<div class="sub-title">${escapeHtml(sec.contextLabel ?? 'السياق')}: ${escapeHtml(inst.label)}</div>`
        : ''
      ctxBlocks.push(
        `${ctxTitle}<table>
          <thead><tr><th>البند / الحقل</th><th>الحالة / القيمة</th><th>الصور المرفقة</th></tr></thead>
          <tbody>${rowsHtml.join('')}</tbody>
        </table>`,
      )
    }

    sectionsHtmlParts.push(
      `<section class="section-block">
        <h2 class="section-title">${escapeHtml(sec.title)}${isHidden ? ' (قسم مخفي — بيانات محفوظة)' : ''}</h2>
        ${ctxBlocks.join('')}
      </section>`,
    )
  }

  const generalPhotos: LinkedPhotoRef[] = submission.attachments
    .filter((a) => a.scopeType === 'form_submission')
    .map((a) => photos.get(a.id))
    .filter((p): p is EmbeddedPhoto => Boolean(p))
    .map((p) => {
      photoSeq += 1
      return {
        photo: p,
        anchorId: `form-photo-${photoSeq}`,
        photoNumber: photoSeq,
        label: `عرض الصورة ${photoSeq}`,
      }
    })

  if (generalPhotos.length > 0) {
    organizedPhotosHtmlParts.push(
      `<div class="photo-group"><div class="sub-title">صور عامة للاستمارة</div><div class="photo-grid">${generalPhotos
        .map((r) => renderPhotoCardHtml(r.photo, 'صورة عامة للاستمارة', r))
        .join('')}</div></div>`,
    )
  }

  const generalPhotosJumpHtml =
    generalPhotos.length > 0
      ? `<div class="note-box"><strong>صور عامة للاستمارة:</strong> ${renderPhotoLinksHtml(generalPhotos)}</div>`
      : ''

  const photosSectionHtml =
    organizedPhotosHtmlParts.length > 0
      ? `<section class="section-block">
          <h2 class="section-title">التوثيق المصوّر (مرتّب حسب البند والسياق)</h2>
          ${organizedPhotosHtmlParts.join('')}
        </section>`
      : `<div class="note-box">لا توجد صور مرفقة بهذه الاستمارة حتى تاريخ الإصدار.</div>`

  const notesHtml = submission.generalNotes
    ? `<section class="section-block"><h2 class="section-title">ملاحظات عامة</h2><div class="note-box">${escapeHtml(submission.generalNotes)}</div></section>`
    : ''

  const bodyHtml = `
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">منفذ ومطابق</div><div class="kpi-val">${doneCount}</div></div>
      <div class="kpi-card"><div class="kpi-label">يحتاج معالجة</div><div class="kpi-val">${fixCount}</div></div>
      <div class="kpi-card"><div class="kpi-label">غير منطبق</div><div class="kpi-val">${naCount}</div></div>
      <div class="kpi-card"><div class="kpi-label">غير مفحوص</div><div class="kpi-val">${uncheckedCount}</div></div>
    </div>
    ${sectionsHtmlParts.join('')}
    ${notesHtml}
    ${generalPhotosJumpHtml}
    ${photosSectionHtml}
  `

  const extraMetaRows: Array<{ label: string; value: string }> = [
    { label: 'رمز وإصدار الاستمارة', value: `${submission.templateCode} — إصدار ${submission.templateVersion} (${submission.categoryLabel})` },
    { label: 'حالة الاستمارة', value: subStatusLabels[submission.status] },
    { label: 'المشرف المنشئ', value: submission.createdByName },
    { label: 'تاريخ التعبئة', value: formatSaudiDateTimeServer(submission.createdAt) },
  ]
  if (submission.title) extraMetaRows.push({ label: 'عنوان النطاق', value: submission.title })
  if (submission.stageName) extraMetaRows.push({ label: 'المرحلة', value: submission.stageName })
  if (submission.stageStartDate || submission.stageEndDate) {
    extraMetaRows.push({
      label: 'فترة المرحلة',
      value: `${submission.stageStartDate ?? '—'} إلى ${submission.stageEndDate ?? '—'}`,
    })
  }

  return wrapOfficialHtmlDocument({
    ...projectBaseMeta(project),
    reportTitle: `استمارة ${submission.templateCode}: ${submission.templateTitle}`,
    reportSubtitle: `${submission.categoryLabel} · إصدار القالب ${submission.templateVersion}`,
    generatedByName: input.generatedByName,
    generatedAtIso: input.generatedAtIso,
    extraMetaRows,
    bodyHtml,
    showSignature: true,
    signatureSupervisorName: submission.createdByName,
    embeddedSignatures: input.embeddedSignatures,
  })
}

export function buildFormSubmissionXlsxSheets(input: FormSubmissionReportInput): XlsxSheet[] {
  const { project, submission, customization } = input
  const labelOverrides = customization?.fieldLabelOverrides ?? {}
  const customFields = customization?.customFields ?? []
  const hiddenSections = new Set(customization?.hiddenSectionKeys ?? [])

  const rows: XlsxRow[] = [
    ...xlsxBannerRows(
      `استمارة ${submission.templateCode}: ${submission.templateTitle}`,
      `المسجد: ${project.mosqueName} | المشروع: ${project.name} (${project.id.slice(0, 8)}) | المشرف: ${submission.createdByName} | الإصدار: ${submission.templateVersion}`,
      5,
    ),
    {
      height: 22,
      cells: [
        { value: 'تاريخ التعبئة (السعودية)', style: 2 },
        { value: formatSaudiDateTimeServer(submission.createdAt), style: 0 },
        { value: 'حالة الاستمارة', style: 2 },
        { value: subStatusLabels[submission.status], style: 0 },
        { value: submission.stageName ? `المرحلة: ${submission.stageName}` : '', style: 0 },
      ],
    },
    {
      height: 24,
      cells: [
        { value: 'القسم', style: 3 },
        { value: 'السياق', style: 3 },
        { value: 'البند / الحقل', style: 3 },
        { value: 'الحالة / القيمة', style: 3 },
        { value: 'عدد الصور المرفقة', style: 3 },
      ],
    },
  ]

  const fieldLabelLookup = new Map<string, string>()
  const contextLabelLookup = new Map<string, string>()

  let rowCounter = 0
  for (const sec of submission.schemaSnapshot.sections) {
    const isHidden = hiddenSections.has(sec.key)
    const instances = submission.payload.contexts[sec.key] ?? [
      { contextKey: 'default', label: sec.title, values: {} },
    ]
    const mergedFields: FormFieldDefinition[] = [
      ...sec.fields,
      ...customFields
        .filter((cf) => cf.sectionKey === sec.key && !sec.fields.some((f) => f.key === cf.key))
        .map((cf) => ({ key: cf.key, label: cf.label, type: cf.type, unit: cf.unit })),
    ].map((f) => ({
      ...f,
      label: labelOverrides[f.key]?.trim() || f.label,
    }))

    for (const f of mergedFields) fieldLabelLookup.set(f.key, f.label)
    for (const inst of instances) {
      contextLabelLookup.set(inst.contextKey, inst.label)
      for (const field of mergedFields) {
        const formatted = formatFieldValueText(field, inst.values[field.key])
        const photoCount = submission.attachments.filter(
          (a) =>
            a.scopeType === 'form_field'
            && a.formContextKey === inst.contextKey
            && a.formFieldKey === field.key,
        ).length
        const baseStyle: XlsxStyleId = rowCounter % 2 === 1 ? 4 : 0
        rows.push({
          cells: [
            { value: isHidden ? `${sec.title} (مخفي — بيانات محفوظة)` : sec.title, style: baseStyle },
            { value: sec.repeatable ? inst.label : '—', style: baseStyle },
            { value: field.label, style: baseStyle },
            { value: formatted.text, style: formatted.xlsxStyle ?? baseStyle },
            { value: photoCount, style: baseStyle },
          ],
        })
        rowCounter += 1
      }
    }
  }

  if (submission.generalNotes) {
    rows.push({
      mergeAcross: 4,
      cells: [{ value: `ملاحظات عامة: ${submission.generalNotes}`, style: 2 }],
    })
  }

  const photoRows: XlsxRow[] = [
    ...xlsxBannerRows(
      `مراجع الصور المرفقة — ${submission.templateCode}`,
      `المشروع: ${project.name} | إجمالي الصور: ${submission.attachments.length}`,
      6,
    ),
    {
      height: 24,
      cells: [
        { value: 'النطاق', style: 3 },
        { value: 'السياق', style: 3 },
        { value: 'البند', style: 3 },
        { value: 'اسم الملف', style: 3 },
        { value: 'المصوّر', style: 3 },
        { value: 'وقت الرفع (السعودية)', style: 3 },
      ],
    },
    ...submission.attachments.map((att, idx): XlsxRow => {
      const s: XlsxStyleId = idx % 2 === 1 ? 4 : 0
      return {
        cells: [
          { value: att.scopeType === 'form_field' ? 'صورة بند' : 'صورة عامة للاستمارة', style: s },
          { value: att.formContextKey ? (contextLabelLookup.get(att.formContextKey) ?? att.formContextKey) : '—', style: s },
          { value: att.formFieldKey ? (fieldLabelLookup.get(att.formFieldKey) ?? att.formFieldKey) : '—', style: s },
          { value: att.originalFilename ?? att.id, style: s },
          { value: att.createdByName, style: s },
          { value: formatSaudiDateTimeServer(att.createdAt), style: s },
        ],
      }
    }),
  ]

  return [
    { name: 'بيانات الاستمارة', columns: [28, 22, 34, 24, 16], rows },
    { name: 'مراجع الصور المرفقة', columns: [20, 22, 28, 28, 20, 28], rows: photoRows },
  ]
}

// =========================================================================
// 2. Daily Follow-up, Visits & Observations Report (PDF + Excel)
// =========================================================================
export interface VisitsReportInput {
  project: ProjectRecord
  visits: VisitRecord[]
  photos: Map<string, EmbeddedPhoto>
  filterLabel: string
  generatedByName: string
  generatedAtIso: string
}

export function buildVisitsReportPdfHtml(input: VisitsReportInput): string {
  const { project, visits, photos, filterLabel } = input
  const totalObs = visits.reduce((sum, v) => sum + v.observations.length, 0)
  const openObs = visits.reduce((sum, v) => sum + v.observations.filter((o) => o.status !== 'resolved').length, 0)
  const totalPhotos = visits.reduce(
    (sum, v) => sum + v.attachments.length + v.observations.reduce((s2, o) => s2 + o.attachments.length, 0),
    0,
  )

  let photoSeq = 0

  const visitsHtml = visits.length === 0
    ? '<div class="note-box">لا توجد زيارات ميدانية ضمن نطاق التصفية المحدد.</div>'
    : visits
        .map((visit, idx) => {
          const visitGeneralRefs: LinkedPhotoRef[] = visit.attachments
            .map((a) => photos.get(a.id))
            .filter((p): p is EmbeddedPhoto => Boolean(p))
            .map((p) => {
              photoSeq += 1
              return {
                photo: p,
                anchorId: `visit-photo-${photoSeq}`,
                photoNumber: photoSeq,
                label: `عرض الصورة ${photoSeq}`,
              }
            })

          const photoCards: string[] = []
          for (const ref of visitGeneralRefs) {
            photoCards.push(renderPhotoCardHtml(ref.photo, 'صورة عامة للزيارة', ref))
          }

          const obsRows = visit.observations.length === 0
            ? '<tr><td colspan="5">لا توجد بنود أو ملاحظات مسجلة في هذه الزيارة.</td></tr>'
            : visit.observations
                .map((obs) => {
                  const obsRefs: LinkedPhotoRef[] = obs.attachments
                    .map((a) => photos.get(a.id))
                    .filter((p): p is EmbeddedPhoto => Boolean(p))
                    .map((p) => {
                      photoSeq += 1
                      return {
                        photo: p,
                        anchorId: `visit-photo-${photoSeq}`,
                        photoNumber: photoSeq,
                        label: `عرض الصورة ${photoSeq}`,
                      }
                    })
                  for (const ref of obsRefs) {
                    photoCards.push(renderPhotoCardHtml(ref.photo, `البند: ${obs.description.slice(0, 80)}`, ref))
                  }

                  const badgeCls =
                    obs.status === 'resolved'
                      ? 'badge-done'
                      : obs.status === 'in_progress'
                        ? 'badge-unchecked'
                        : 'badge-fix'
                  return `<tr>
                    <td><strong>${escapeHtml(obs.description)}</strong>${obs.notes ? `<br/><span style="color:#465d56">${escapeHtml(obs.notes)}</span>` : ''}</td>
                    <td>${escapeHtml(obs.location ?? '—')}</td>
                    <td>${escapeHtml(obs.categoryLabel ?? '—')}</td>
                    <td><span class="badge ${badgeCls}">${escapeHtml(obsStatusLabels[obs.status])}</span></td>
                    <td><div>${escapeHtml(obs.createdByName)}</div>${obsRefs.length > 0 ? renderPhotoLinksHtml(obsRefs) : ''}</td>
                  </tr>`
                })
                .join('')

          return `<section class="section-block">
            <h2 class="section-title">الزيارة ${idx + 1} — ${escapeHtml(formatSaudiDateTimeServer(visit.occurredAt))} (المشرف: ${escapeHtml(visit.createdByName)})</h2>
            ${visit.notes ? `<div class="note-box"><strong>ملاحظات عامة:</strong> ${escapeHtml(visit.notes)}</div>` : ''}
            ${visit.followUpActions ? `<div class="note-box"><strong>الأعمال المطلوبة للمتابعة القادمة:</strong> ${escapeHtml(visit.followUpActions)}</div>` : ''}
            ${visitGeneralRefs.length > 0 ? `<div class="note-box"><strong>صور عامة للزيارة:</strong> ${renderPhotoLinksHtml(visitGeneralRefs)}</div>` : ''}
            <table>
              <thead><tr><th style="width:34%">الأعمال / الملاحظة</th><th style="width:15%">الموقع</th><th style="width:13%">التصنيف</th><th style="width:14%">الحالة</th><th style="width:24%">المنشئ / الصور</th></tr></thead>
              <tbody>${obsRows}</tbody>
            </table>
            ${photoCards.length > 0 ? `<div class="sub-title">الصور المرفقة بالزيارة والبنود (${photoCards.length})</div><div class="photo-grid">${photoCards.join('')}</div>` : ''}
          </section>`
        })
        .join('')

  const bodyHtml = `
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">عدد الزيارات</div><div class="kpi-val">${visits.length}</div></div>
      <div class="kpi-card"><div class="kpi-label">إجمالي البنود والملاحظات</div><div class="kpi-val">${totalObs}</div></div>
      <div class="kpi-card"><div class="kpi-label">ملاحظات مفتوحة / قيد المعالجة</div><div class="kpi-val">${openObs}</div></div>
      <div class="kpi-card"><div class="kpi-label">إجمالي الصور الموثّقة</div><div class="kpi-val">${totalPhotos}</div></div>
    </div>
    ${visitsHtml}
  `

  return wrapOfficialHtmlDocument({
    ...projectBaseMeta(project),
    reportTitle: 'تقرير المتابعة اليومية والزيارات والملاحظات',
    reportSubtitle: filterLabel || 'جميع الزيارات المسجّلة',
    generatedByName: input.generatedByName,
    generatedAtIso: input.generatedAtIso,
    bodyHtml,
    showSignature: true,
  })
}

export function buildVisitsReportXlsxSheets(input: VisitsReportInput): XlsxSheet[] {
  const { project, visits, filterLabel } = input
  const safeFilter = filterLabel || 'جميع الزيارات المسجّلة'
  const visitRows: XlsxRow[] = [
    ...xlsxBannerRows('تقرير المتابعة اليومية والزيارات', `المسجد: ${project.mosqueName} | المشروع: ${project.name} | ${safeFilter}`, 6),
    {
      height: 24,
      cells: [
        { value: 'تاريخ ووقت الزيارة (السعودية)', style: 3 },
        { value: 'المشرف المنشئ', style: 3 },
        { value: 'عدد البنود', style: 3 },
        { value: 'عدد الصور', style: 3 },
        { value: 'ملاحظات عامة', style: 3 },
        { value: 'الأعمال المطلوبة للمتابعة القادمة', style: 3 },
      ],
    },
    ...visits.map((v, idx): XlsxRow => {
      const s: XlsxStyleId = idx % 2 === 1 ? 4 : 0
      const pCount = v.attachments.length + v.observations.reduce((acc, o) => acc + o.attachments.length, 0)
      return {
        cells: [
          { value: formatSaudiDateTimeServer(v.occurredAt), style: s },
          { value: v.createdByName, style: s },
          { value: v.observations.length, style: s },
          { value: pCount, style: s },
          { value: v.notes || '—', style: s },
          { value: v.followUpActions || '—', style: s },
        ],
      }
    }),
  ]

  const allObs: Array<{ visit: VisitRecord; obs: ObservationRecord }> = []
  const allPhotos: Array<{ scope: string; target: string; att: AttachmentRecord }> = []
  for (const v of visits) {
    for (const att of v.attachments) allPhotos.push({ scope: 'صورة زيارة', target: formatSaudiDateTimeServer(v.occurredAt), att })
    for (const obs of v.observations) {
      allObs.push({ visit: v, obs })
      for (const att of obs.attachments) allPhotos.push({ scope: 'صورة بند/ملاحظة', target: obs.description, att })
    }
  }

  const obsRows: XlsxRow[] = [
    ...xlsxBannerRows('البنود والملاحظات الميدانية', `المشروع: ${project.name} | إجمالي البنود: ${allObs.length}`, 7),
    {
      height: 24,
      cells: [
        { value: 'تاريخ الزيارة', style: 3 },
        { value: 'الوصف / العمل المتابَع', style: 3 },
        { value: 'الموقع', style: 3 },
        { value: 'التصنيف', style: 3 },
        { value: 'الحالة', style: 3 },
        { value: 'ملاحظات تفصيلية', style: 3 },
        { value: 'المنشئ', style: 3 },
      ],
    },
    ...allObs.map(({ visit, obs }, idx): XlsxRow => {
      const s: XlsxStyleId = idx % 2 === 1 ? 4 : 0
      const stStyle: XlsxStyleId = obs.status === 'resolved' ? 5 : obs.status === 'open' ? 6 : s
      return {
        cells: [
          { value: formatSaudiDateTimeServer(visit.occurredAt), style: s },
          { value: obs.description, style: s },
          { value: obs.location ?? '—', style: s },
          { value: obs.categoryLabel ?? '—', style: s },
          { value: obsStatusLabels[obs.status], style: stStyle },
          { value: obs.notes || '—', style: s },
          { value: obs.createdByName, style: s },
        ],
      }
    }),
  ]

  const photoRows: XlsxRow[] = [
    ...xlsxBannerRows('مراجع صور الزيارات والملاحظات', `إجمالي الصور: ${allPhotos.length}`, 5),
    {
      height: 24,
      cells: [
        { value: 'النوع', style: 3 },
        { value: 'البند / الزيارة المرتبطة', style: 3 },
        { value: 'اسم الملف', style: 3 },
        { value: 'المصوّر', style: 3 },
        { value: 'وقت الرفع (السعودية)', style: 3 },
      ],
    },
    ...allPhotos.map((p, idx): XlsxRow => {
      const s: XlsxStyleId = idx % 2 === 1 ? 4 : 0
      return {
        cells: [
          { value: p.scope, style: s },
          { value: p.target, style: s },
          { value: p.att.originalFilename ?? p.att.id, style: s },
          { value: p.att.createdByName, style: s },
          { value: formatSaudiDateTimeServer(p.att.createdAt), style: s },
        ],
      }
    }),
  ]

  return [
    { name: 'الزيارات والمتابعة اليومية', columns: [28, 22, 12, 12, 34, 34], rows: visitRows },
    { name: 'البنود والملاحظات', columns: [26, 36, 18, 16, 16, 30, 20], rows: obsRows },
    { name: 'مراجع الصور', columns: [18, 36, 26, 20, 28], rows: photoRows },
  ]
}

// =========================================================================
// 3. Measurements, Quantities & Costs Financial Comparison Report (PDF + Excel)
// =========================================================================
export interface CostsReportInput {
  project: ProjectRecord
  measurements: MeasurementRecord[]
  quantities: QuantityItemRecord[]
  costs: ProjectCostsResponse
  generatedByName: string
  generatedAtIso: string
}

export function buildCostsReportPdfHtml(input: CostsReportInput): string {
  const { project, measurements, quantities, costs } = input

  const summaryRowsHtml =
    costs.totals.length === 0
      ? '<tr><td colspan="6">لم تُسجّل بنود تكلفة بعد لهذا المشروع.</td></tr>'
      : costs.totals
          .map((t) => {
            const cmp = computeVarianceSummary(t)
            const estText = t.estimated.total !== null
              ? formatMoney(t.estimated.total, t.currency)
              : `غير مكتمل (لم يُحدد) — جزئي معروف: ${formatMoney(t.estimated.knownSubtotal, t.currency)} · غير مسعّر: ${t.estimated.unknownCount}`
            const actText = t.actual.total !== null
              ? formatMoney(t.actual.total, t.currency)
              : `غير مكتمل (لم يُحدد) — جزئي معروف: ${formatMoney(t.actual.knownSubtotal, t.currency)} · غير مسعّر: ${t.actual.unknownCount}`
            return `<tr>
              <td><strong>${escapeHtml(t.currency)}</strong></td>
              <td>${escapeHtml(estText)}</td>
              <td>${escapeHtml(actText)}</td>
              <td><span class="badge ${cmp.badgeClass}">${escapeHtml(cmp.statusLabel)}</span></td>
              <td><strong>${escapeHtml(cmp.varianceText)}</strong></td>
              <td>${t.estimated.unknownCount + t.actual.unknownCount}</td>
            </tr>`
          })
          .join('')

  const costItemsHtml =
    costs.items.length === 0
      ? '<tr><td colspan="8">لا توجد بنود تكاليف مسجلة.</td></tr>'
      : costs.items
          .map((item) => {
            const qtyCell = item.resolvedQuantity !== null
              ? `${formatNumDisplay(item.resolvedQuantity)} ${unitShort[item.quantityUnit]}`
              : '<span class="badge badge-unknown">لم يُحدد</span>'
            const priceCell = item.directAmount !== null
              ? `مبلغ مباشر: ${formatMoney(item.directAmount, item.currency)}`
              : item.unitPrice !== null
                ? `سعر وحدة: ${formatMoney(item.unitPrice, item.currency)}`
                : '<span class="badge badge-unknown">لم يُحدد</span>'
            const amtCell = item.amount !== null
              ? `<strong>${escapeHtml(formatMoney(item.amount, item.currency))}</strong>`
              : '<span class="badge badge-unknown">لم يُحدد</span>'
            return `<tr>
              <td class="ltr nowrap">${escapeHtml(item.quantityItemKey)}</td>
              <td>${escapeHtml(item.quantityDescription)}</td>
              <td class="nowrap">${escapeHtml(costKindLabels[item.kind])}</td>
              <td class="nowrap">${qtyCell}</td>
              <td>${priceCell}</td>
              <td class="nowrap">${amtCell}</td>
              <td class="nowrap">${escapeHtml(verifyLabels[item.verificationStatus])}</td>
              <td>${escapeHtml(item.createdByName)}</td>
            </tr>`
          })
          .join('')

  const qtyRowsHtml =
    quantities.length === 0
      ? '<tr><td colspan="5">لا توجد بنود كميات مسجلة.</td></tr>'
      : quantities
          .map((q) => {
            const valCell = q.resolvedQuantity !== null
              ? `${formatNumDisplay(q.resolvedQuantity)} ${unitShort[q.unit]}`
              : '<span class="badge badge-unknown">لم يُحدد</span>'
            return `<tr>
              <td class="ltr">${escapeHtml(q.itemKey)}</td>
              <td>${escapeHtml(q.description)}</td>
              <td>${valCell}</td>
              <td>${escapeHtml(q.measurementLabel ?? 'كمية مباشرة')}</td>
              <td>${escapeHtml(q.createdByName)}</td>
            </tr>`
          })
          .join('')

  const measRowsHtml =
    measurements.length === 0
      ? '<tr><td colspan="6">لا توجد مقاسات مسجلة.</td></tr>'
      : measurements
          .map((m) => {
            const dims = [
              m.length ? `ط:${m.length}` : '',
              m.width ? `ع:${m.width}` : '',
              m.height ? `ا:${m.height}` : '',
              m.itemCount ? `×${m.itemCount}` : '',
              Number(m.deduction) > 0 ? `−فتحات:${m.deduction}` : '',
            ]
              .filter(Boolean)
              .join(' | ')
            return `<tr>
              <td>${escapeHtml(m.label ?? 'مقاس ميداني')}</td>
              <td>${escapeHtml(methodLabels[m.method])}</td>
              <td class="ltr">${escapeHtml(dims || '—')}</td>
              <td><strong>${m.computedQuantity !== null ? `${escapeHtml(formatNumDisplay(m.computedQuantity))} ${unitShort[m.unit]}` : 'لم يُحدد'}</strong></td>
              <td>${escapeHtml(m.observationDescription ?? '—')}</td>
              <td>${escapeHtml(m.createdByName)}</td>
            </tr>`
          })
          .join('')

  const bodyHtml = `
    <div class="note-box">
      <strong>قاعدة الدقة المالية:</strong> تُفصل التكاليف التقديرية عن الفعلية لكل عملة، وتُعرض أي قيمة غير مسعّرة كـ «لم يُحدد» ولا تُعامل أبدًا كصفر. في المشاريع المشتركة يُحتسب كل بند مرة واحدة فقط على مستوى المشروع دون تكرار.
    </div>

    <section class="section-block">
      <h2 class="section-title">ملخص المقارنة المالية (التقديري مقابل الفعلي)</h2>
      <table>
        <thead><tr><th>العملة</th><th>إجمالي التقديري</th><th>إجمالي الفعلي</th><th>حالة المقارنة</th><th>الفرق</th><th>بنود غير مسعّرة</th></tr></thead>
        <tbody>${summaryRowsHtml}</tbody>
      </table>
    </section>

    <section class="section-block">
      <h2 class="section-title">تفاصيل بنود التكاليف (${costs.items.length})</h2>
      <table>
        <thead><tr><th>الرمز</th><th>وصف البند</th><th>النوع</th><th>الكمية</th><th>التسعير</th><th>الإجمالي</th><th>التحقق</th><th>المنشئ</th></tr></thead>
        <tbody>${costItemsHtml}</tbody>
      </table>
    </section>

    <section class="section-block">
      <h2 class="section-title">بنود حصر الكميات (${quantities.length})</h2>
      <table>
        <thead><tr><th>الرمز</th><th>الوصف</th><th>الكمية المحسوبة</th><th>المصدر</th><th>المنشئ</th></tr></thead>
        <tbody>${qtyRowsHtml}</tbody>
      </table>
    </section>

    <section class="section-block">
      <h2 class="section-title">سجل المقاسات الهندسية (${measurements.length})</h2>
      <table>
        <thead><tr><th>العنوان</th><th>الطريقة</th><th>الأبعاد والفتحات</th><th>الصافي</th><th>الملاحظة المرتبطة</th><th>المنشئ</th></tr></thead>
        <tbody>${measRowsHtml}</tbody>
      </table>
    </section>
  `

  return wrapOfficialHtmlDocument({
    ...projectBaseMeta(project),
    reportTitle: 'تقرير حصر الكميات والمقاسات والتكاليف والمقارنة المالية',
    reportSubtitle: project.type === 'shared' ? 'مشروع مشترك — إجماليات موحّدة دون تكرار' : 'تقرير مالي وهندسي رسمي',
    generatedByName: input.generatedByName,
    generatedAtIso: input.generatedAtIso,
    bodyHtml,
    showSignature: true,
  })
}

export function buildCostsReportXlsxSheets(input: CostsReportInput): XlsxSheet[] {
  const { project, measurements, quantities, costs } = input

  const summaryRows: XlsxRow[] = [
    ...xlsxBannerRows(
      'ملخص المقارنة المالية للمشروع',
      `المسجد: ${project.mosqueName} | المشروع: ${project.name} | القيم غير المسعّرة تُعرض «لم يُحدد» ولا تُحوّل إلى صفر`,
      7,
    ),
    {
      height: 24,
      cells: [
        { value: 'العملة', style: 3 },
        { value: 'إجمالي التقديري', style: 3 },
        { value: 'الجزئي المعروف (تقديري)', style: 3 },
        { value: 'إجمالي الفعلي', style: 3 },
        { value: 'الجزئي المعروف (فعلي)', style: 3 },
        { value: 'حالة المقارنة والفرق', style: 3 },
        { value: 'عدد البنود غير المسعّرة', style: 3 },
      ],
    },
    ...costs.totals.map((t, idx): XlsxRow => {
      const s: XlsxStyleId = idx % 2 === 1 ? 4 : 0
      const cmp = computeVarianceSummary(t)
      const estTotal = toSafeNumberOrNull(t.estimated.total)
      const estKnown = toSafeNumberOrNull(t.estimated.knownSubtotal)
      const actTotal = toSafeNumberOrNull(t.actual.total)
      const actKnown = toSafeNumberOrNull(t.actual.knownSubtotal)
      return {
        cells: [
          { value: t.currency, style: s },
          estTotal !== null ? { value: estTotal, style: s } : { value: 'لم يُحدد (غير مكتمل)', style: 7 },
          estKnown !== null ? { value: estKnown, style: s } : { value: 'لم يُحدد', style: 7 },
          actTotal !== null ? { value: actTotal, style: s } : { value: 'لم يُحدد (غير مكتمل)', style: 7 },
          actKnown !== null ? { value: actKnown, style: s } : { value: 'لم يُحدد', style: 7 },
          { value: `${cmp.statusLabel} (${cmp.varianceText})`, style: cmp.xlsxStyle },
          { value: t.estimated.unknownCount + t.actual.unknownCount, style: s },
        ],
      }
    }),
  ]

  const costItemRows: XlsxRow[] = [
    ...xlsxBannerRows('تفاصيل بنود التكاليف التقديرية والفعلية', `المشروع: ${project.name} | عدد البنود: ${costs.items.length}`, 9),
    {
      height: 24,
      cells: [
        { value: 'رمز البند', style: 3 },
        { value: 'وصف البند', style: 3 },
        { value: 'النوع', style: 3 },
        { value: 'الكمية', style: 3 },
        { value: 'الوحدة', style: 3 },
        { value: 'سعر الوحدة / مبلغ مباشر', style: 3 },
        { value: 'الإجمالي', style: 3 },
        { value: 'العملة', style: 3 },
        { value: 'حالة التحقق', style: 3 },
      ],
    },
    ...costs.items.map((item, idx): XlsxRow => {
      const s: XlsxStyleId = idx % 2 === 1 ? 4 : 0
      const qtyNum = toSafeNumberOrNull(item.resolvedQuantity)
      const amtNum = toSafeNumberOrNull(item.amount)
      const priceVal = item.directAmount !== null
        ? `مباشر: ${formatNumDisplay(item.directAmount)}`
        : item.unitPrice !== null
          ? formatNumDisplay(item.unitPrice)
          : null
      return {
        cells: [
          { value: item.quantityItemKey, style: s },
          { value: item.quantityDescription, style: s },
          { value: costKindLabels[item.kind], style: s },
          qtyNum !== null ? { value: qtyNum, style: s } : { value: 'لم يُحدد', style: 7 },
          { value: unitShort[item.quantityUnit], style: s },
          priceVal !== null ? { value: priceVal, style: s } : { value: 'لم يُحدد', style: 7 },
          amtNum !== null ? { value: amtNum, style: s } : { value: 'لم يُحدد', style: 7 },
          { value: item.currency, style: s },
          { value: verifyLabels[item.verificationStatus], style: s },
        ],
      }
    }),
  ]

  const qtyMeasRows: XlsxRow[] = [
    ...xlsxBannerRows('المقاسات وبنود حصر الكميات', `المقاسات: ${measurements.length} | بنود الحصر: ${quantities.length}`, 6),
    {
      height: 24,
      cells: [
        { value: 'رمز البند', style: 3 },
        { value: 'الوصف', style: 3 },
        { value: 'الكمية الصافية', style: 3 },
        { value: 'الوحدة', style: 3 },
        { value: 'المصدر / المقاس', style: 3 },
        { value: 'المنشئ', style: 3 },
      ],
    },
    ...quantities.map((q, idx): XlsxRow => {
      const s: XlsxStyleId = idx % 2 === 1 ? 4 : 0
      const qNum = toSafeNumberOrNull(q.resolvedQuantity)
      return {
        cells: [
          { value: q.itemKey, style: s },
          { value: q.description, style: s },
          qNum !== null ? { value: qNum, style: s } : { value: 'لم يُحدد', style: 7 },
          { value: unitShort[q.unit], style: s },
          { value: q.measurementLabel ?? 'كمية مباشرة', style: s },
          { value: q.createdByName, style: s },
        ],
      }
    }),
  ]

  return [
    { name: 'ملخص المقارنة المالية', columns: [12, 22, 22, 22, 22, 32, 18], rows: summaryRows },
    { name: 'بنود التكاليف', columns: [16, 32, 14, 14, 10, 22, 16, 10, 16], rows: costItemRows },
    { name: 'المقاسات وحصر الكميات', columns: [16, 34, 16, 12, 24, 20], rows: qtyMeasRows },
  ]
}

// =========================================================================
// 4. Comprehensive Project Executive Summary Report (PDF + Excel)
// =========================================================================
export interface ExecutiveSummaryInput {
  project: ProjectRecord
  visits: VisitRecord[]
  observations: ObservationRecord[]
  formsCatalog: ProjectFormsCatalogResponse
  quantities: QuantityItemRecord[]
  costs: ProjectCostsResponse
  generatedByName: string
  generatedAtIso: string
}

export function buildExecutiveSummaryPdfHtml(input: ExecutiveSummaryInput): string {
  const { project, visits, observations, formsCatalog, quantities, costs } = input
  const openObs = observations.filter((o) => o.status !== 'resolved')
  const completedForms = formsCatalog.submissions.filter((s) => s.status === 'completed').length

  const formsRowsHtml =
    formsCatalog.submissions.length === 0
      ? '<tr><td colspan="6">لم تُعبّأ استمارات هندسية بعد لهذا المشروع.</td></tr>'
      : formsCatalog.submissions
          .map((sub) => {
            const cls = sub.status === 'completed' ? 'badge-done' : 'badge-unchecked'
            return `<tr>
              <td class="ltr"><strong>${escapeHtml(sub.templateCode)}</strong></td>
              <td>${escapeHtml(sub.templateTitle)}${sub.title ? ` — ${escapeHtml(sub.title)}` : ''}</td>
              <td>إصدار ${sub.templateVersion}</td>
              <td><span class="badge ${cls}">${escapeHtml(subStatusLabels[sub.status])}</span></td>
              <td>${sub.attachmentCount}</td>
              <td>${escapeHtml(sub.createdByName)} · ${escapeHtml(formatSaudiDateTimeServer(sub.updatedAt))}</td>
            </tr>`
          })
          .join('')

  const openObsHtml =
    openObs.length === 0
      ? '<tr><td colspan="4">لا توجد ملاحظات مفتوحة حاليًا.</td></tr>'
      : openObs
          .slice(0, 30)
          .map(
            (o) => `<tr>
              <td><strong>${escapeHtml(o.description)}</strong></td>
              <td>${escapeHtml(o.location ?? '—')}</td>
              <td><span class="badge ${o.status === 'open' ? 'badge-fix' : 'badge-unchecked'}">${escapeHtml(obsStatusLabels[o.status])}</span></td>
              <td>${escapeHtml(o.createdByName)}</td>
            </tr>`,
          )
          .join('')

  const costsSummaryHtml =
    costs.totals.length === 0
      ? '<tr><td colspan="5">لم تُسجّل تكاليف بعد.</td></tr>'
      : costs.totals
          .map((t) => {
            const cmp = computeVarianceSummary(t)
            return `<tr>
              <td><strong>${escapeHtml(t.currency)}</strong></td>
              <td>${t.estimated.total !== null ? escapeHtml(formatMoney(t.estimated.total, t.currency)) : '<span class="badge badge-unknown">لم يُحدد (غير مكتمل)</span>'}</td>
              <td>${t.actual.total !== null ? escapeHtml(formatMoney(t.actual.total, t.currency)) : '<span class="badge badge-unknown">لم يُحدد (غير مكتمل)</span>'}</td>
              <td><span class="badge ${cmp.badgeClass}">${escapeHtml(cmp.statusLabel)}</span></td>
              <td><strong>${escapeHtml(cmp.varianceText)}</strong></td>
            </tr>`
          })
          .join('')

  const bodyHtml = `
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">الزيارات الميدانية</div><div class="kpi-val">${visits.length}</div></div>
      <div class="kpi-card"><div class="kpi-label">ملاحظات مفتوحة / إجمالي</div><div class="kpi-val">${openObs.length} / ${observations.length}</div></div>
      <div class="kpi-card"><div class="kpi-label">الاستمارات المعبّأة (مكتملة)</div><div class="kpi-val">${formsCatalog.submissions.length} (${completedForms})</div></div>
      <div class="kpi-card"><div class="kpi-label">بنود حصر الكميات</div><div class="kpi-val">${quantities.length}</div></div>
    </div>

    <section class="section-block">
      <h2 class="section-title">ملخص الاستمارات الهندسية المعبّأة (${formsCatalog.submissions.length})</h2>
      <table>
        <thead><tr><th>الرمز</th><th>الاستمارة</th><th>الإصدار</th><th>الحالة</th><th>الصور</th><th>المنشئ وآخر تحديث</th></tr></thead>
        <tbody>${formsRowsHtml}</tbody>
      </table>
    </section>

    <section class="section-block">
      <h2 class="section-title">الملاحظات المفتوحة وقيد المعالجة (${openObs.length})</h2>
      <table>
        <thead><tr><th>الملاحظة</th><th>الموقع</th><th>الحالة</th><th>المنشئ</th></tr></thead>
        <tbody>${openObsHtml}</tbody>
      </table>
    </section>

    <section class="section-block">
      <h2 class="section-title">الملخص المالي والمقارنة</h2>
      <table>
        <thead><tr><th>العملة</th><th>إجمالي التقديري</th><th>إجمالي الفعلي</th><th>الحالة</th><th>الفرق</th></tr></thead>
        <tbody>${costsSummaryHtml}</tbody>
      </table>
    </section>
  `

  return wrapOfficialHtmlDocument({
    ...projectBaseMeta(project),
    reportTitle: 'التقرير الشامل للمشروع — الملخص التنفيذي',
    reportSubtitle: 'ملخص تنفيذي موحّد للزيارات والاستمارات والملاحظات والتكاليف',
    generatedByName: input.generatedByName,
    generatedAtIso: input.generatedAtIso,
    bodyHtml,
    showSignature: true,
  })
}

export function buildExecutiveSummaryXlsxSheets(input: ExecutiveSummaryInput): XlsxSheet[] {
  const { project, visits, observations, formsCatalog, quantities, costs } = input
  const openObs = observations.filter((o) => o.status !== 'resolved')

  const execRows: XlsxRow[] = [
    ...xlsxBannerRows('التقرير الشامل للمشروع — الملخص التنفيذي', `المسجد: ${project.mosqueName} | المشروع: ${project.name}`, 2),
    { cells: [{ value: 'معرّف المشروع', style: 2 }, { value: project.id, style: 0 }] },
    { cells: [{ value: 'نوع المشروع', style: 2 }, { value: projectKindLabels[project.type], style: 0 }] },
    { cells: [{ value: 'حالة المشروع', style: 2 }, { value: projectStatusLabels[project.status ?? 'active'] ?? project.status ?? '', style: 0 }] },
    { cells: [{ value: 'المشرفون المسؤولون', style: 2 }, { value: project.supervisors.map((s) => s.name).join('، '), style: 0 }] },
    { cells: [{ value: 'عدد الزيارات الميدانية', style: 2 }, { value: visits.length, style: 0 }] },
    { cells: [{ value: 'إجمالي الملاحظات', style: 2 }, { value: observations.length, style: 0 }] },
    { cells: [{ value: 'الملاحظات المفتوحة وقيد المعالجة', style: 2 }, { value: openObs.length, style: openObs.length > 0 ? 6 : 5 }] },
    { cells: [{ value: 'الاستمارات الهندسية المعبّأة', style: 2 }, { value: formsCatalog.submissions.length, style: 0 }] },
    { cells: [{ value: 'بنود حصر الكميات', style: 2 }, { value: quantities.length, style: 0 }] },
    { cells: [{ value: 'تاريخ إصدار التقرير', style: 2 }, { value: formatSaudiDateTimeServer(input.generatedAtIso), style: 0 }] },
  ]

  const formRows: XlsxRow[] = [
    ...xlsxBannerRows('ملخص الاستمارات الهندسية', `عدد الاستمارات المعبّأة: ${formsCatalog.submissions.length}`, 6),
    {
      height: 24,
      cells: [
        { value: 'الرمز', style: 3 },
        { value: 'الاستمارة', style: 3 },
        { value: 'الإصدار', style: 3 },
        { value: 'الحالة', style: 3 },
        { value: 'الصور', style: 3 },
        { value: 'المنشئ', style: 3 },
      ],
    },
    ...formsCatalog.submissions.map((sub, idx): XlsxRow => {
      const s: XlsxStyleId = idx % 2 === 1 ? 4 : 0
      return {
        cells: [
          { value: sub.templateCode, style: s },
          { value: sub.title ? `${sub.templateTitle} — ${sub.title}` : sub.templateTitle, style: s },
          { value: sub.templateVersion, style: s },
          { value: subStatusLabels[sub.status], style: sub.status === 'completed' ? 5 : s },
          { value: sub.attachmentCount, style: s },
          { value: sub.createdByName, style: s },
        ],
      }
    }),
  ]

  const openRows: XlsxRow[] = [
    ...xlsxBannerRows('الملاحظات المفتوحة وقيد المعالجة', `العدد: ${openObs.length}`, 4),
    {
      height: 24,
      cells: [
        { value: 'الملاحظة', style: 3 },
        { value: 'الموقع', style: 3 },
        { value: 'الحالة', style: 3 },
        { value: 'المنشئ', style: 3 },
      ],
    },
    ...openObs.map((o, idx): XlsxRow => {
      const s: XlsxStyleId = idx % 2 === 1 ? 4 : 0
      return {
        cells: [
          { value: o.description, style: s },
          { value: o.location ?? '—', style: s },
          { value: obsStatusLabels[o.status], style: o.status === 'open' ? 6 : s },
          { value: o.createdByName, style: s },
        ],
      }
    }),
  ]

  const costRows: XlsxRow[] = [
    ...xlsxBannerRows('ملخص التكاليف لكل عملة', `القيم غير المسعّرة تُعرض «لم يُحدد»`, 5),
    {
      height: 24,
      cells: [
        { value: 'العملة', style: 3 },
        { value: 'إجمالي التقديري', style: 3 },
        { value: 'إجمالي الفعلي', style: 3 },
        { value: 'حالة المقارنة', style: 3 },
        { value: 'الفرق', style: 3 },
      ],
    },
    ...costs.totals.map((t, idx): XlsxRow => {
      const s: XlsxStyleId = idx % 2 === 1 ? 4 : 0
      const cmp = computeVarianceSummary(t)
      const est = toSafeNumberOrNull(t.estimated.total)
      const act = toSafeNumberOrNull(t.actual.total)
      return {
        cells: [
          { value: t.currency, style: s },
          est !== null ? { value: est, style: s } : { value: 'لم يُحدد', style: 7 },
          act !== null ? { value: act, style: s } : { value: 'لم يُحدد', style: 7 },
          { value: cmp.statusLabel, style: cmp.xlsxStyle },
          { value: cmp.varianceText, style: cmp.xlsxStyle },
        ],
      }
    }),
  ]

  return [
    { name: 'الملخص التنفيذي', columns: [32, 46], rows: execRows },
    { name: 'الاستمارات الهندسية', columns: [12, 38, 12, 18, 12, 22], rows: formRows },
    { name: 'الملاحظات المفتوحة', columns: [42, 20, 18, 22], rows: openRows },
    { name: 'ملخص التكاليف', columns: [12, 22, 22, 30, 20], rows: costRows },
  ]
}

// =========================================================================
// 5. Contractor Defects & Before/After Report (PDF — strictly ZERO costs/prices)
// =========================================================================
export interface DefectsContractorReportInput {
  project: ProjectRecord
  defects: ProjectDefectRecord[]
  photos: Map<string, EmbeddedPhoto>
  onlyOpen?: boolean
  generatedByName: string
  generatedAtIso: string
}

export function buildDefectsContractorPdfHtml(input: DefectsContractorReportInput): string {
  const { project, photos, onlyOpen } = input
  const filtered = onlyOpen ? input.defects.filter((d) => d.status === 'open') : input.defects
  const openCount = filtered.filter((d) => d.status === 'open').length
  const resolvedCount = filtered.filter((d) => d.status === 'resolved').length
  const withBeforeAfter = filtered.filter((d) => d.beforePhotos.length > 0 && d.afterPhotos.length > 0).length

  let photoSeq = 0
  const defectPhotoRefs = filtered.map((d) => {
    const beforeRefs: LinkedPhotoRef[] = d.beforePhotos
      .map((a) => photos.get(a.id))
      .filter((p): p is EmbeddedPhoto => Boolean(p))
      .map((p) => {
        photoSeq += 1
        return {
          photo: p,
          anchorId: `defect-photo-${photoSeq}`,
          photoNumber: photoSeq,
          label: `قبل (صورة ${photoSeq})`,
        }
      })
    const afterRefs: LinkedPhotoRef[] = d.afterPhotos
      .map((a) => photos.get(a.id))
      .filter((p): p is EmbeddedPhoto => Boolean(p))
      .map((p) => {
        photoSeq += 1
        return {
          photo: p,
          anchorId: `defect-photo-${photoSeq}`,
          photoNumber: photoSeq,
          label: `بعد (صورة ${photoSeq})`,
        }
      })
    return { beforeRefs, afterRefs }
  })

  const summaryRows =
    filtered.length === 0
      ? '<tr><td colspan="6">لا توجد عيوب أو ملاحظات مطلوبة للمعالجة حاليًا.</td></tr>'
      : filtered
          .map((d, idx) => {
            const stBadge = d.status === 'resolved'
              ? '<span class="badge badge-done">تمت المعالجة</span>'
              : '<span class="badge badge-fix">مفتوحة — مطلوبة للمعالجة</span>'
            const { beforeRefs, afterRefs } = defectPhotoRefs[idx] ?? { beforeRefs: [], afterRefs: [] }
            const allRefs = [...beforeRefs, ...afterRefs]
            return `<tr>
              <td class="nowrap"><strong>${idx + 1}</strong></td>
              <td><strong>${escapeHtml(d.title)}</strong>${d.notes ? `<div style="font-size:8pt;color:#465d56;margin-top:2px">${escapeHtml(d.notes)}</div>` : ''}</td>
              <td class="nowrap">${escapeHtml(d.sourceBadge)}</td>
              <td>${escapeHtml(d.location ?? '—')}</td>
              <td class="nowrap">${stBadge}</td>
              <td>${renderPhotoLinksHtml(allRefs)}</td>
            </tr>`
          })
          .join('')

  const detailBlocks = filtered
    .map((d, idx) => {
      const { beforeRefs, afterRefs } = defectPhotoRefs[idx] ?? { beforeRefs: [], afterRefs: [] }

      let photosHtml = ''
      if (beforeRefs.length > 0 && afterRefs.length > 0) {
        photosHtml = `<div class="before-after-grid">
          <div class="before-after-col">
            <span class="before-after-tag before-after-tag--before">قبل الإصلاح</span>
            ${beforeRefs.map((r) => renderPhotoCardHtml(r.photo, `قبل — ${d.title}`, r)).join('')}
          </div>
          <div class="before-after-col">
            <span class="before-after-tag before-after-tag--after">بعد الإصلاح</span>
            ${afterRefs.map((r) => renderPhotoCardHtml(r.photo, `بعد — ${d.title}`, r)).join('')}
          </div>
        </div>`
      } else if (beforeRefs.length > 0) {
        photosHtml = `<div class="photo-grid">${beforeRefs.map((r) => renderPhotoCardHtml(r.photo, `توثيق العيب — ${d.title}`, r)).join('')}</div>`
      } else if (afterRefs.length > 0) {
        photosHtml = `<div class="photo-grid">${afterRefs.map((r) => renderPhotoCardHtml(r.photo, `بعد الإصلاح — ${d.title}`, r)).join('')}</div>`
      }

      if (!photosHtml && !d.resolutionNotes) return ''

      return `<div class="photo-group">
        <div class="sub-title">${idx + 1}. ${escapeHtml(d.title)} · ${escapeHtml(d.sourceBadge)}${d.location ? ` — ${escapeHtml(d.location)}` : ''}</div>
        ${d.resolutionNotes ? `<div class="note-box"><strong>ملاحظة الإصلاح:</strong> ${escapeHtml(d.resolutionNotes)}${d.resolvedByName ? ` — (${escapeHtml(d.resolvedByName)}${d.resolvedAt ? ` · ${escapeHtml(formatSaudiDateTimeServer(d.resolvedAt))}` : ''})` : ''}</div>` : ''}
        ${photosHtml}
      </div>`
    })
    .filter(Boolean)
    .join('')

  const bodyHtml = `
    <div class="note-box">
      <strong>ملاحظة للمقاول:</strong> يقتصر هذا التقرير على الملاحظات والعيوب الميدانية المطلوبة للمعالجة ومواقعها وصور التوثيق (قبل / بعد) دون أي بيانات مالية.
    </div>

    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-label">إجمالي البنود بالتقرير</div><div class="kpi-val">${filtered.length}</div></div>
      <div class="kpi-card"><div class="kpi-label">مفتوحة للمعالجة</div><div class="kpi-val">${openCount}</div></div>
      <div class="kpi-card"><div class="kpi-label">تمت المعالجة</div><div class="kpi-val">${resolvedCount}</div></div>
      <div class="kpi-card"><div class="kpi-label">مقارنات قبل / بعد</div><div class="kpi-val">${withBeforeAfter}</div></div>
    </div>

    <section class="section-block">
      <h2 class="section-title">قائمة العيوب والملاحظات (${filtered.length})</h2>
      <table>
        <thead><tr><th>#</th><th>وصف العيب / البند</th><th>المصدر</th><th>الموقع</th><th>الحالة</th><th>الصور</th></tr></thead>
        <tbody>${summaryRows}</tbody>
      </table>
    </section>

    ${detailBlocks ? `<section class="section-block"><h2 class="section-title">التوثيق المصوّر ومقارنة قبل / بعد</h2>${detailBlocks}</section>` : ''}
  `

  return wrapOfficialHtmlDocument({
    ...projectBaseMeta(project),
    reportTitle: 'تقرير العيوب والملاحظات للمقاول',
    reportSubtitle: onlyOpen ? 'العيوب المفتوحة المطلوبة للمعالجة فقط' : 'قائمة العيوب الشاملة مع صور قبل / بعد',
    generatedByName: input.generatedByName,
    generatedAtIso: input.generatedAtIso,
    bodyHtml,
    showSignature: true,
  })
}

