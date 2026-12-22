// Canonical single source of truth for the 41 Engineering Inspection Forms (V17 weighted, total = 100%).
// Verbatim Arabic titles, sections, items, subfields, multi-day trackers, and F22 zone matrices
// are loaded directly from ./masajid-forms-41-weighted.json without any abbreviation or rewriting.
import rawCatalog from './masajid-forms-41-weighted.json' with { type: 'json' }
import type {
  EngineeringFormCategoryCode,
  FormFieldDefinition,
  FormSchemaSnapshot,
  FormSectionDefinition,
  PortalStageNumber,
  V17FormPayload,
  V17FormTemplate,
} from './forms.ts'

interface RawWeightedCatalog {
  version: string
  organization: string
  totalForms: number
  totalWeight: number
  forms: V17FormTemplate[]
}

const catalogData = rawCatalog as unknown as RawWeightedCatalog

export const V17_CATALOG_VERSION = catalogData.version
export const V17_ORGANIZATION_NAME = catalogData.organization
export const V17_TOTAL_WEIGHT = catalogData.totalWeight
export const V17_FORMS: readonly V17FormTemplate[] = catalogData.forms

const v17ByCode = new Map<string, V17FormTemplate>()
for (const form of V17_FORMS) {
  v17ByCode.set(form.code, form)
}

export function getV17FormByCode(code: string | null | undefined): V17FormTemplate | undefined {
  if (!code) return undefined
  return v17ByCode.get(code.trim().toUpperCase())
}

export function getV17FormWeight(code: string | null | undefined): number {
  return getV17FormByCode(code)?.weight ?? 0
}

export function getV17PortalStage(code: string | null | undefined): PortalStageNumber | undefined {
  return getV17FormByCode(code)?.portalStage
}

export const PORTAL_STAGE_CATEGORIES: ReadonlyArray<{
  stage: PortalStageNumber
  key: string
  label: string
  shortLabel: string
}> = [
  { stage: 1, key: 'stage_1', label: 'التجهيز والأساسات', shortLabel: 'الأساسات' },
  { stage: 2, key: 'stage_2', label: 'الهيكل والعظم', shortLabel: 'العظم' },
  { stage: 3, key: 'stage_3', label: 'التأسيسات', shortLabel: 'التأسيسات' },
  { stage: 4, key: 'stage_4', label: 'التشطيبات', shortLabel: 'التشطيبات' },
  { stage: 5, key: 'stage_5', label: 'التجهيزات والأنظمة', shortLabel: 'التجهيزات' },
  { stage: 6, key: 'stage_6', label: 'الاستلام والتسليم', shortLabel: 'الاستلام' },
]

export const engineeringFormCategories: ReadonlyArray<{
  code: EngineeringFormCategoryCode
  label: string
}> = [
  { code: 'prep_foundations', label: 'التجهيز والأساسات' },
  { code: 'structure_masonry', label: 'الهيكل الإنشائي والمباني' },
  { code: 'mep_insulation', label: 'التأسيسات والعزل' },
  { code: 'finishing', label: 'التشطيبات' },
]

export function mapPortalStageToCategoryCode(stage: PortalStageNumber): EngineeringFormCategoryCode {
  if (stage === 1) return 'prep_foundations'
  if (stage === 2) return 'structure_masonry'
  if (stage === 3) return 'mep_insulation'
  return 'finishing'
}

export function mapCategoryCodeToPortalStages(categoryCode: string): PortalStageNumber[] {
  switch (categoryCode) {
    case 'prep_foundations':
      return [1]
    case 'structure_masonry':
      return [2]
    case 'mep_insulation':
      return [3]
    case 'finishing':
      return [4, 5, 6]
    default:
      return []
  }
}

export interface CatalogTemplateSeed {
  code: string
  formNumber: number
  title: string
  categoryCode: EngineeringFormCategoryCode
  categoryLabel: string
  portalStage: PortalStageNumber
  portalStageName: string
  weight: number
  subGroup: string
  description: string
  schema: FormSchemaSnapshot
}

function buildSchemaFromV17(form: V17FormTemplate): FormSchemaSnapshot {
  if (form.layout === 'zone_matrix' && form.matrices && form.matrices.length > 0) {
    const sections: FormSectionDefinition[] = form.matrices.map((m) => ({
      key: `matrix_${m.matrixIndex}`,
      title: `جدول اللياسة (${m.matrixIndex})`,
      repeatable: false,
      fields: m.zones.map((zone, zi): FormFieldDefinition => ({
        key: `zone_${zi + 1}`,
        label: zone,
        type: 'status',
      })),
    }))
    return { sections }
  }

  const sections: FormSectionDefinition[] = (form.sections ?? []).map((sec, si) => ({
    key: `sec_${si + 1}`,
    title: sec.title,
    repeatable: false,
    fields: sec.items.map((item): FormFieldDefinition => ({
      key: `item_${item.number}`,
      label: item.text,
      type: 'status',
      ...(item.noteTemplate ? { placeholder: item.noteTemplate } : {}),
    })),
  }))

  return {
    sections: sections.length > 0
      ? sections
      : [{ key: 'sec_1', title: form.title, repeatable: false, fields: [{ key: 'item_1', label: form.title, type: 'status' }] }],
  }
}

export const ENGINEERING_FORMS_CATALOG: readonly CatalogTemplateSeed[] = V17_FORMS.map((form) => {
  const num = Number(form.code.replace(/\D/g, '')) || 0
  const categoryCode = mapPortalStageToCategoryCode(form.portalStage)
  return {
    code: form.code,
    formNumber: num,
    title: form.title,
    categoryCode,
    categoryLabel: form.portalStageName,
    portalStage: form.portalStage,
    portalStageName: form.portalStageName,
    weight: form.weight,
    subGroup: form.subGroup,
    description: `${form.portalStageName} · وزن هندسي ${form.weight.toFixed(1)}% · ${form.itemCount} بند`,
    schema: buildSchemaFromV17(form),
  }
})

export const DEFAULT_MULTI_BATCH_CODES: ReadonlySet<string> = new Set([
  'F04',
  'F07',
  'F08',
  'F14',
])

export function isDefaultMultiBatchForm(code: string | null | undefined): boolean {
  if (!code) return false
  return DEFAULT_MULTI_BATCH_CODES.has(code.trim().toUpperCase())
}

export interface V17BatchSummary {
  totalBatches: number
  completedBatches: number
  inProgressBatches: number
  isMultiBatchMode: boolean
  itemClosed: boolean
  activeBatchId: string
  activeBatchName: string
}

export function summarizeV17Batches(
  code: string | null | undefined,
  payload: { v17?: V17FormPayload } | null | undefined,
  submissionStatus?: 'draft' | 'completed',
): V17BatchSummary {
  const v17 = payload?.v17
  const batches = Array.isArray(v17?.batches) && v17.batches.length > 0 ? v17.batches : null
  const totalBatches = batches ? batches.length : 1
  const completedBatches = batches
    ? batches.filter((b) => b.status === 'completed').length
    : submissionStatus === 'completed'
      ? 1
      : 0
  const inProgressBatches = Math.max(0, totalBatches - completedBatches)
  const isMultiBatchMode = isDefaultMultiBatchForm(code) || totalBatches > 1

  let itemClosed: boolean
  if (isMultiBatchMode) {
    if (typeof v17?.itemClosed === 'boolean') {
      itemClosed = v17.itemClosed
    } else {
      // Legacy compatibility: previously completed multi-batch form before batches were introduced
      itemClosed = !batches && submissionStatus === 'completed'
    }
  } else {
    // Single-batch regular form: counts immediately when batch/submission is approved
    itemClosed =
      v17?.itemClosed === true ||
      submissionStatus === 'completed' ||
      completedBatches >= 1
  }

  const activeBatch = batches
    ? batches.find((b) => b.id === v17?.activeBatchId) ?? batches[batches.length - 1]
    : undefined

  return {
    totalBatches,
    completedBatches,
    inProgressBatches,
    isMultiBatchMode,
    itemClosed,
    activeBatchId: activeBatch?.id ?? 'batch_1',
    activeBatchName: activeBatch?.name ?? 'الدفعة 1',
  }
}

/**
 * Counts completed items and total items for a submission payload (or active batch) against a V17 form definition.
 * Safely handles batches, flat V17 payloads, and legacy payloads (fallback without crashing).
 */
export function computeV17SubmissionProgress(
  form: V17FormTemplate | undefined,
  payload: { contexts?: Record<string, Array<{ values?: Record<string, unknown> }>>; v17?: V17FormPayload } | null | undefined,
): { completedItems: number; totalItems: number; percent: number } {
  if (!form) {
    return { completedItems: 0, totalItems: 0, percent: 0 }
  }

  const v17 = payload?.v17
  const batches = Array.isArray(v17?.batches) && v17.batches.length > 0 ? v17.batches : null
  const activeBatch = batches
    ? batches.find((b) => b.id === v17?.activeBatchId) ?? batches[batches.length - 1]
    : undefined
  const activeItems = activeBatch?.items ?? v17?.items
  const activeMatrices = activeBatch?.matrices ?? v17?.matrices

  if (form.layout === 'zone_matrix') {
    const matrices = form.matrices ?? []
    let totalZones = 0
    let completedZones = 0
    for (const m of matrices) {
      const checkColCount = m.columns.filter((c) => c.trim() !== 'الملاحظات').length
      const mData = activeMatrices?.[String(m.matrixIndex)]?.cells ?? {}
      for (let zi = 0; zi < m.zones.length; zi++) {
        totalZones += 1
        let hasAnyChecked = false
        for (let ci = 0; ci < checkColCount; ci++) {
          if (mData[`${zi}_${ci}`] === true) {
            hasAnyChecked = true
            break
          }
        }
        if (hasAnyChecked) completedZones += 1
      }
    }
    const percent = totalZones > 0 ? Math.round((completedZones / totalZones) * 100) : 0
    return { completedItems: completedZones, totalItems: totalZones, percent }
  }

  const allItems = (form.sections ?? []).flatMap((s) => s.items)
  const totalItems = allItems.length
  if (totalItems === 0) return { completedItems: 0, totalItems: 0, percent: 0 }

  if (activeItems && typeof activeItems === 'object') {
    let completedItems = 0
    for (const item of allItems) {
      const entry = activeItems[String(item.number)]
      if (entry?.checked === true) {
        completedItems += 1
      }
    }
    return {
      completedItems,
      totalItems,
      percent: Math.round((completedItems / totalItems) * 100),
    }
  }

  // Safe fallback for legacy payloads saved with old `contexts` structure
  let legacyDone = 0
  if (payload?.contexts && typeof payload.contexts === 'object') {
    for (const instances of Object.values(payload.contexts)) {
      if (!Array.isArray(instances)) continue
      for (const inst of instances) {
        if (!inst || typeof inst.values !== 'object' || !inst.values) continue
        for (const val of Object.values(inst.values)) {
          if (val === 'done' || val === true) legacyDone += 1
        }
      }
    }
  }
  const clamped = Math.min(totalItems, legacyDone)
  return {
    completedItems: clamped,
    totalItems,
    percent: Math.round((clamped / totalItems) * 100),
  }
}
