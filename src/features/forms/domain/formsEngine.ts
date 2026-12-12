// Pure domain logic for the Versioned Engineering Forms Engine (zero React / DB dependencies).
import type {
  FormContextInstance,
  FormFieldDefinition,
  FormFieldValue,
  FormSchemaSnapshot,
  FormSectionDefinition,
  FormSubmissionPayload,
  FormSubmissionStatus,
  FormTemplateSummary,
  InspectionItemStatus,
  ProjectFormCustomization,
} from '../../../../shared/forms'

export const inspectionStatusLabels: Record<InspectionItemStatus, string> = {
  unchecked: 'غير مفحوص',
  done: 'منفذ ومطابق',
  needs_fix: 'يحتاج معالجة',
  not_applicable: 'غير منطبق',
}

export const submissionStatusLabels: Record<FormSubmissionStatus, string> = {
  draft: 'مسودة محفوظة',
  completed: 'مكتملة',
}

export function normalizeArabicSearch(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/[\u064b-\u065f\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
}

export function filterFormTemplates(
  templates: readonly FormTemplateSummary[],
  options: {
    query: string
    categoryCode: string
    showHidden: boolean
  },
): FormTemplateSummary[] {
  const q = normalizeArabicSearch(options.query)
  return templates.filter((t) => {
    if (!options.showHidden && t.hiddenInProject) return false
    if (options.categoryCode !== 'all' && t.categoryCode !== options.categoryCode) return false
    if (!q) return true
    const haystack = normalizeArabicSearch(`${t.code} ${t.formNumber} ${t.title} ${t.categoryLabel} ${t.description}`)
    return haystack.includes(q)
  })
}

export interface ResolvedSection extends FormSectionDefinition {
  hiddenByCustomization: boolean
  hasSavedData: boolean
  visibleFields: FormFieldDefinition[]
  hiddenFieldsWithData: FormFieldDefinition[]
}

export function isMeaningfulFieldValue(value: FormFieldValue | undefined): boolean {
  if (value === null || value === undefined) return false
  if (typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string') {
    const trimmed = value.trim()
    return trimmed.length > 0 && trimmed !== 'unchecked'
  }
  return false
}

export function sectionHasSavedData(
  sectionKey: string,
  payload: FormSubmissionPayload | null | undefined,
): boolean {
  const instances = payload?.contexts?.[sectionKey]
  if (!instances || instances.length === 0) return false
  return instances.some((inst) => Object.values(inst.values).some(isMeaningfulFieldValue))
}

export function fieldHasSavedData(
  sectionKey: string,
  fieldKey: string,
  payload: FormSubmissionPayload | null | undefined,
): boolean {
  const instances = payload?.contexts?.[sectionKey]
  if (!instances || instances.length === 0) return false
  return instances.some((inst) => isMeaningfulFieldValue(inst.values[fieldKey]))
}

/**
 * Resolves a template schema snapshot together with project-level customization
 * (section ordering, show/hide, field label overrides, project-local custom fields)
 * while NEVER discarding historical data saved in hidden sections or old fields.
 */
export function resolveEffectiveSections(
  schema: FormSchemaSnapshot,
  customization: ProjectFormCustomization | null,
  payload?: FormSubmissionPayload | null,
): {
  visibleSections: ResolvedSection[]
  hiddenSectionsWithData: ResolvedSection[]
  allSections: ResolvedSection[]
} {
  const hiddenSections = new Set(customization?.hiddenSectionKeys ?? [])
  const hiddenFields = new Set(customization?.hiddenFieldKeys ?? [])
  const labelOverrides = customization?.fieldLabelOverrides ?? {}
  const customFields = customization?.customFields ?? []
  const orderList = customization?.sectionOrder ?? []

  const orderIndex = new Map<string, number>()
  orderList.forEach((key, idx) => orderIndex.set(key, idx))

  const orderedBase = [...schema.sections].sort((a, b) => {
    const ia = orderIndex.has(a.key) ? orderIndex.get(a.key)! : Number.MAX_SAFE_INTEGER
    const ib = orderIndex.has(b.key) ? orderIndex.get(b.key)! : Number.MAX_SAFE_INTEGER
    if (ia !== ib) return ia - ib
    return 0
  })

  const allSections: ResolvedSection[] = orderedBase.map((sec) => {
    const extras: FormFieldDefinition[] = customFields
      .filter((cf) => cf.sectionKey === sec.key && !sec.fields.some((f) => f.key === cf.key))
      .map((cf) => ({
        key: cf.key,
        label: cf.label,
        type: cf.type,
        unit: cf.unit,
        placeholder: cf.placeholder,
        options: cf.options,
        isCustom: true,
      }))

    const mergedFields: FormFieldDefinition[] = [...sec.fields, ...extras].map((f) => ({
      ...f,
      label: labelOverrides[f.key]?.trim() ? labelOverrides[f.key]!.trim() : f.label,
      hidden: Boolean(f.hidden) || hiddenFields.has(f.key),
    }))

    const visibleFields = mergedFields.filter((f) => !f.hidden)
    const hiddenFieldsWithData = mergedFields.filter(
      (f) => f.hidden && fieldHasSavedData(sec.key, f.key, payload),
    )
    const hiddenByCustomization = hiddenSections.has(sec.key)
    const hasSavedData = sectionHasSavedData(sec.key, payload)

    return {
      ...sec,
      fields: mergedFields,
      hiddenByCustomization,
      hasSavedData,
      visibleFields,
      hiddenFieldsWithData,
    }
  })

  const visibleSections = allSections.filter((s) => !s.hiddenByCustomization)
  const hiddenSectionsWithData = allSections.filter((s) => s.hiddenByCustomization && s.hasSavedData)

  return { visibleSections, hiddenSectionsWithData, allSections }
}

/**
 * Ensures every section in the schema has at least its default context instance(s),
 * while preserving any existing contexts (including extra repeated contexts or old keys).
 */
export function initializePayloadForSchema(
  schema: FormSchemaSnapshot,
  existing?: FormSubmissionPayload | null,
): FormSubmissionPayload {
  const contexts: Record<string, FormContextInstance[]> = {}
  if (existing?.contexts) {
    for (const [k, list] of Object.entries(existing.contexts)) {
      contexts[k] = list.map((item) => ({
        contextKey: item.contextKey,
        label: item.label,
        values: { ...item.values },
      }))
    }
  }

  for (const section of schema.sections) {
    const current = contexts[section.key]
    if (!current || current.length === 0) {
      if (section.repeatable && section.defaultContexts && section.defaultContexts.length > 0) {
        contexts[section.key] = section.defaultContexts.map((c) => ({
          contextKey: c.contextKey,
          label: c.label,
          values: {},
        }))
      } else {
        contexts[section.key] = [
          {
            contextKey: 'default',
            label: section.repeatable ? `${section.contextLabel ?? 'السياق'} 1` : section.title,
            values: {},
          },
        ]
      }
    }
  }

  return { contexts }
}

export function addContextInstance(
  payload: FormSubmissionPayload,
  section: FormSectionDefinition,
  customLabel?: string,
): { payload: FormSubmissionPayload; added: FormContextInstance } {
  const existing = payload.contexts[section.key] ?? []
  const used = new Set(existing.map((c) => c.contextKey))
  let seq = existing.length + 1
  let contextKey = `ctx_${seq}`
  while (used.has(contextKey)) {
    seq += 1
    contextKey = `ctx_${seq}`
  }
  const label = customLabel?.trim() || `${section.contextLabel ?? 'سياق'} ${seq}`
  const added: FormContextInstance = { contextKey, label, values: {} }
  return {
    payload: {
      contexts: {
        ...payload.contexts,
        [section.key]: [...existing, added],
      },
    },
    added,
  }
}

export function updateContextFieldValue(
  payload: FormSubmissionPayload,
  sectionKey: string,
  contextKey: string,
  fieldKey: string,
  value: FormFieldValue,
): FormSubmissionPayload {
  const list = payload.contexts[sectionKey] ?? []
  return {
    contexts: {
      ...payload.contexts,
      [sectionKey]: list.map((inst) =>
        inst.contextKey === contextKey
          ? { ...inst, values: { ...inst.values, [fieldKey]: value } }
          : inst,
      ),
    },
  }
}

export function renameContextInstance(
  payload: FormSubmissionPayload,
  sectionKey: string,
  contextKey: string,
  newLabel: string,
): FormSubmissionPayload {
  const trimmed = newLabel.trim()
  if (!trimmed) return payload
  const list = payload.contexts[sectionKey] ?? []
  return {
    contexts: {
      ...payload.contexts,
      [sectionKey]: list.map((inst) =>
        inst.contextKey === contextKey ? { ...inst, label: trimmed } : inst,
      ),
    },
  }
}

export interface SubmissionProgressSummary {
  totalStatusItems: number
  doneCount: number
  needsFixCount: number
  notApplicableCount: number
  uncheckedCount: number
}

export function summarizeSubmissionProgress(
  schema: FormSchemaSnapshot,
  payload: FormSubmissionPayload,
  customization: ProjectFormCustomization | null = null,
): SubmissionProgressSummary {
  const { visibleSections } = resolveEffectiveSections(schema, customization, payload)
  let totalStatusItems = 0
  let doneCount = 0
  let needsFixCount = 0
  let notApplicableCount = 0
  let uncheckedCount = 0

  for (const sec of visibleSections) {
    const statusFields = sec.visibleFields.filter((f) => f.type === 'status')
    const instances = payload.contexts[sec.key] ?? [{ contextKey: 'default', label: sec.title, values: {} }]
    for (const inst of instances) {
      for (const field of statusFields) {
        totalStatusItems += 1
        const val = inst.values[field.key]
        if (val === 'done') doneCount += 1
        else if (val === 'needs_fix') needsFixCount += 1
        else if (val === 'not_applicable') notApplicableCount += 1
        else uncheckedCount += 1
      }
    }
  }

  return { totalStatusItems, doneCount, needsFixCount, notApplicableCount, uncheckedCount }
}

/**
 * Validates that field values inside a submission payload match their declared field types
 * (preserving unknown/old fields from earlier template versions without rejecting them).
 */
export function validatePayloadAgainstSchema(
  schema: FormSchemaSnapshot,
  payload: FormSubmissionPayload,
  customization: ProjectFormCustomization | null = null,
): { ok: true } | { ok: false; error: string } {
  const fieldMap = new Map<string, FormFieldDefinition>()
  for (const sec of schema.sections) {
    for (const f of sec.fields) fieldMap.set(`${sec.key}.${f.key}`, f)
  }
  for (const cf of customization?.customFields ?? []) {
    fieldMap.set(`${cf.sectionKey}.${cf.key}`, {
      key: cf.key,
      label: cf.label,
      type: cf.type,
      options: cf.options,
    })
  }

  const validStatuses = new Set<string>(['unchecked', 'done', 'needs_fix', 'not_applicable'])
  for (const [sectionKey, instances] of Object.entries(payload.contexts)) {
    for (const inst of instances) {
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(inst.contextKey)) {
        return { ok: false, error: `معرّف السياق غير صالح في القسم ${sectionKey}.` }
      }
      for (const [fieldKey, val] of Object.entries(inst.values)) {
        if (val === null || val === undefined || val === '') continue
        const def = fieldMap.get(`${sectionKey}.${fieldKey}`)
        if (!def) continue // Preserve legacy/custom values cleanly across versions.
        if (def.type === 'status' && (typeof val !== 'string' || !validStatuses.has(val))) {
          return { ok: false, error: `قيمة الحالة غير صالحة للبند «${def.label}».` }
        }
        if (def.type === 'number') {
          if (typeof val === 'number') {
            if (!Number.isFinite(val)) return { ok: false, error: `القيمة الرقمية غير صالحة للبند «${def.label}».` }
          } else if (typeof val === 'string') {
            const parsed = Number(val)
            if (!Number.isFinite(parsed)) return { ok: false, error: `القيمة الرقمية غير صالحة للبند «${def.label}».` }
          } else {
            return { ok: false, error: `القيمة الرقمية غير صالحة للبند «${def.label}».` }
          }
        }
        if (def.type === 'boolean' && typeof val !== 'boolean') {
          return { ok: false, error: `قيمة نعم/لا غير صالحة للبند «${def.label}».` }
        }
      }
    }
  }
  return { ok: true }
}

// Local draft persistence helpers (localStorage) for field resilience.
export interface LocalFormDraft {
  title: string
  stageName: string
  stageStartDate: string
  stageEndDate: string
  visitId: string
  generalNotes: string
  payload: FormSubmissionPayload
  updatedAt: string
}

const DRAFT_PREFIX = 'masajid:form-draft:v1:'

export function formDraftKey(projectId: string, templateId: string, submissionId?: string): string {
  return `${DRAFT_PREFIX}${projectId}:${templateId}:${submissionId ?? 'new'}`
}

export function loadFormDraft(key: string): LocalFormDraft | null {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return null
    return JSON.parse(raw) as LocalFormDraft
  } catch {
    return null
  }
}

export function saveFormDraft(key: string, draft: LocalFormDraft): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(draft))
  } catch {
    // Ignore storage quota errors gracefully.
  }
}

export function clearFormDraft(key: string): void {
  try {
    window.localStorage.removeItem(key)
  } catch {
    // Ignore storage errors gracefully.
  }
}
