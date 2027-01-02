import type { Pool, PoolClient } from 'pg'
import {
  computeV17SubmissionProgress,
  getV17FormByCode,
  mapPortalStageToCategoryCode,
  summarizeV17Batches,
} from '../../shared/engineeringFormsCatalog.ts'
import {
  applyV17Customization,
  compactV17Customization,
} from '../../shared/v17Customization.ts'
import type { AllowedImageMediaType, AttachmentRecord, AttachmentScope } from '../../shared/field.ts'
import type {
  EngineeringFormCategoryCode,
  FormFieldDefinition,
  FormFieldType,
  FormSchemaSnapshot,
  FormSubmissionPayload,
  FormSubmissionRecord,
  FormSubmissionStatus,
  FormTemplateDetail,
  FormTemplateSummary,
  ProjectCustomFieldDefinition,
  ProjectFormCustomization,
  ProjectFormsCatalogResponse,
  StructurePropagationResult,
  StructurePropagationTarget,
  V17BatchRecord,
  V17DayEntry,
  V17FormCustomization,
  V17FormPayload,
  V17ItemData,
  V17MatrixData,
} from '../../shared/forms.ts'
import { inputObject, text, uuid, ValidationError } from '../contracts/validation.ts'
import { withActor, type TrustedSession } from '../data/session.ts'
import { ForbiddenError, requirePermission } from '../domain/authorization.ts'
import { NotFoundError } from '../domain/errors.ts'

export class FormConflictError extends Error {
  readonly code: 'FORM_OWNED_BY_OTHER' | 'FORM_LOCKED'
  constructor(code: 'FORM_OWNED_BY_OTHER' | 'FORM_LOCKED', message: string) {
    super(message)
    this.code = code
  }
}

const validFieldTypes: readonly FormFieldType[] = ['status', 'text', 'textarea', 'number', 'boolean', 'select', 'date']
const validStatuses: readonly FormSubmissionStatus[] = ['draft', 'completed']
const validInspectionStatuses = new Set(['unchecked', 'done', 'needs_fix', 'not_applicable'])
const keyPattern = /^[a-z][a-z0-9_]{0,63}$/
const contextKeyPattern = /^[a-zA-Z0-9_-]{1,64}$/
const datePattern = /^\d{4}-\d{2}-\d{2}$/

function optionalText(value: unknown, field: string, max: number): string {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string' || value.trim().length > max) throw new ValidationError(`${field}: invalid text`)
  return value.trim()
}

function optionalDate(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !datePattern.test(value.trim())) throw new ValidationError(`${field}: expected YYYY-MM-DD`)
  return value.trim()
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value
}

function toDateStr(value: Date | string | null): string | null {
  if (!value) return null
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return value.slice(0, 10)
}

function validateSchemaSnapshot(raw: unknown): FormSchemaSnapshot {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ValidationError('schema: expected object')
  const obj = raw as Record<string, unknown>
  if (!Array.isArray(obj.sections) || obj.sections.length === 0) {
    throw new ValidationError('schema.sections: at least one section is required')
  }
  const seenSectionKeys = new Set<string>()
  const sections = obj.sections.map((rawSec, idx) => {
    if (!rawSec || typeof rawSec !== 'object' || Array.isArray(rawSec)) {
      throw new ValidationError(`schema.sections[${idx}]: invalid section`)
    }
    const s = rawSec as Record<string, unknown>
    const key = typeof s.key === 'string' ? s.key.trim() : ''
    if (!keyPattern.test(key) || seenSectionKeys.has(key)) {
      throw new ValidationError(`schema.sections[${idx}].key: invalid or duplicate key`)
    }
    seenSectionKeys.add(key)
    const title = text(s.title, `schema.sections[${idx}].title`, 200)
    const description = optionalText(s.description, `schema.sections[${idx}].description`, 600)
    if (typeof s.repeatable !== 'boolean') {
      throw new ValidationError(`schema.sections[${idx}].repeatable: expected boolean`)
    }
    const contextLabel = optionalText(s.contextLabel, `schema.sections[${idx}].contextLabel`, 100)
    let defaultContexts: Array<{ contextKey: string; label: string }> | undefined
    if (s.defaultContexts !== undefined) {
      if (!Array.isArray(s.defaultContexts)) throw new ValidationError(`schema.sections[${idx}].defaultContexts: expected array`)
      defaultContexts = s.defaultContexts.map((c, ci) => {
        if (!c || typeof c !== 'object' || Array.isArray(c)) throw new ValidationError(`defaultContexts[${ci}]: invalid`)
        const co = c as Record<string, unknown>
        const ck = typeof co.contextKey === 'string' ? co.contextKey.trim() : ''
        if (!contextKeyPattern.test(ck)) throw new ValidationError(`defaultContexts[${ci}].contextKey: invalid`)
        return { contextKey: ck, label: text(co.label, `defaultContexts[${ci}].label`, 120) }
      })
    }
    if (!Array.isArray(s.fields) || s.fields.length === 0) {
      throw new ValidationError(`schema.sections[${idx}].fields: at least one field is required`)
    }
    const seenFieldKeys = new Set<string>()
    const fields: FormFieldDefinition[] = s.fields.map((rawF, fi) => {
      if (!rawF || typeof rawF !== 'object' || Array.isArray(rawF)) {
        throw new ValidationError(`schema.sections[${idx}].fields[${fi}]: invalid`)
      }
      const f = rawF as Record<string, unknown>
      const fk = typeof f.key === 'string' ? f.key.trim() : ''
      if (!keyPattern.test(fk) || seenFieldKeys.has(fk)) {
        throw new ValidationError(`fields[${fi}].key: invalid or duplicate key`)
      }
      seenFieldKeys.add(fk)
      const label = text(f.label, `fields[${fi}].label`, 200)
      if (typeof f.type !== 'string' || !validFieldTypes.includes(f.type as FormFieldType)) {
        throw new ValidationError(`fields[${fi}].type: invalid field type`)
      }
      const unit = optionalText(f.unit, `fields[${fi}].unit`, 40)
      const placeholder = optionalText(f.placeholder, `fields[${fi}].placeholder`, 200)
      let options: string[] | undefined
      if (f.options !== undefined) {
        if (!Array.isArray(f.options) || f.options.some((o) => typeof o !== 'string' || !o.trim())) {
          throw new ValidationError(`fields[${fi}].options: invalid options`)
        }
        options = f.options.map((o) => o.trim())
      }
      return {
        key: fk,
        label,
        type: f.type as FormFieldType,
        ...(unit ? { unit } : {}),
        ...(placeholder ? { placeholder } : {}),
        ...(options ? { options } : {}),
        ...(f.hidden === true ? { hidden: true } : {}),
      }
    })
    return {
      key,
      title,
      ...(description ? { description } : {}),
      repeatable: s.repeatable,
      ...(contextLabel ? { contextLabel } : {}),
      ...(defaultContexts ? { defaultContexts } : {}),
      fields,
    }
  })
  return { sections }
}

function validateV17ItemsMap(raw: unknown, prefix: string): Record<string, V17ItemData> {
  if (typeof raw !== 'object' || Array.isArray(raw) || !raw) {
    throw new ValidationError(`${prefix}: expected object`)
  }
  const cleanItems: Record<string, V17ItemData> = {}
  for (const [itemKey, itemVal] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{1,3}$/.test(itemKey)) {
      throw new ValidationError(`${prefix}.${itemKey}: invalid item number`)
    }
    if (!itemVal || typeof itemVal !== 'object' || Array.isArray(itemVal)) {
      throw new ValidationError(`${prefix}.${itemKey}: expected object`)
    }
    const it = itemVal as Record<string, unknown>
    const entry: V17ItemData = {
      checked: Boolean(it.checked),
      note: typeof it.note === 'string' ? it.note.slice(0, 2000) : '',
    }
    if (Array.isArray(it.days)) {
      const cleanDays: V17DayEntry[] = []
      for (const d of it.days.slice(0, 60)) {
        if (!d || typeof d !== 'object' || Array.isArray(d)) continue
        const dobj = d as Record<string, unknown>
        const id = typeof dobj.id === 'string' && dobj.id.trim() ? dobj.id.trim().slice(0, 64) : `d_${cleanDays.length + 1}`
        const label = typeof dobj.label === 'string' ? dobj.label.trim().slice(0, 80) : `يوم ${cleanDays.length + 1}`
        const date = typeof dobj.date === 'string' && datePattern.test(dobj.date.trim()) ? dobj.date.trim() : ''
        cleanDays.push({ id, label, date, done: dobj.done !== false })
      }
      entry.days = cleanDays
    }
    if (it.subfields && typeof it.subfields === 'object' && !Array.isArray(it.subfields)) {
      const cleanSub: Record<string, string> = {}
      for (const [sk, sv] of Object.entries(it.subfields as Record<string, unknown>)) {
        if (!/^r\d{1,2}_c\d{1,2}$/.test(sk)) continue
        if (typeof sv === 'string') cleanSub[sk] = sv.slice(0, 300)
        else if (typeof sv === 'number' && Number.isFinite(sv)) cleanSub[sk] = String(sv)
      }
      entry.subfields = cleanSub
    }
    if (Array.isArray(it.extraColumns)) {
      const cleanCols = it.extraColumns
        .slice(0, 50)
        .filter((c): c is string => typeof c === 'string')
        .map((c) => c.trim().slice(0, 80))
        .filter(Boolean)
      if (cleanCols.length > 0) entry.extraColumns = cleanCols
    }
    if (typeof it.extraEntryRows === 'number' && Number.isInteger(it.extraEntryRows) && it.extraEntryRows > 0) {
      entry.extraEntryRows = Math.min(it.extraEntryRows, 50)
    }
    cleanItems[itemKey] = entry
  }
  return cleanItems
}

function validateV17MatricesMap(raw: unknown, prefix: string): Record<string, V17MatrixData> {
  if (typeof raw !== 'object' || Array.isArray(raw) || !raw) {
    throw new ValidationError(`${prefix}: expected object`)
  }
  const cleanMatrices: Record<string, V17MatrixData> = {}
  for (const [mKey, mVal] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^\d{1,2}$/.test(mKey)) continue
    if (!mVal || typeof mVal !== 'object' || Array.isArray(mVal)) continue
    const mObj = mVal as Record<string, unknown>
    const rawCells = mObj.cells
    const cells: Record<string, boolean | string> = {}
    if (rawCells && typeof rawCells === 'object' && !Array.isArray(rawCells)) {
      for (const [ck, cv] of Object.entries(rawCells as Record<string, unknown>)) {
        if (!/^\d{1,3}_\d{1,2}$/.test(ck)) continue
        if (typeof cv === 'boolean') cells[ck] = cv
        else if (typeof cv === 'string' && cv.trim()) cells[ck] = cv.slice(0, 300)
      }
    }
    cleanMatrices[mKey] = { cells }
  }
  return cleanMatrices
}

function validateV17Customization(raw: unknown): V17FormCustomization | undefined {
  if (typeof raw !== 'object' || Array.isArray(raw) || !raw) {
    throw new ValidationError('payload.v17.customization: expected object')
  }
  const src = raw as Record<string, unknown>
  if (src.textOverrides !== undefined && src.textOverrides !== null) {
    if (typeof src.textOverrides !== 'object' || Array.isArray(src.textOverrides)) {
      throw new ValidationError('payload.v17.customization.textOverrides: expected object')
    }
    for (const [key, value] of Object.entries(src.textOverrides as Record<string, unknown>)) {
      if (!/^\d{1,3}$/.test(key)) throw new ValidationError('payload.v17.customization.textOverrides: invalid item number')
      if (typeof value !== 'string') throw new ValidationError('payload.v17.customization.textOverrides: expected text')
    }
  }
  if (src.extraItems !== undefined && src.extraItems !== null && !Array.isArray(src.extraItems)) {
    throw new ValidationError('payload.v17.customization.extraItems: expected array')
  }
  if (src.extraSections !== undefined && src.extraSections !== null && !Array.isArray(src.extraSections)) {
    throw new ValidationError('payload.v17.customization.extraSections: expected array')
  }
  return compactV17Customization(src as V17FormCustomization)
}

function validateV17Payload(raw: unknown): V17FormPayload | undefined {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ValidationError('payload.v17: expected object')
  }
  const src = raw as Record<string, unknown>
  const out: V17FormPayload = { schemaVersion: 17 }

  if (src.stageNumber !== undefined && src.stageNumber !== null) {
    out.stageNumber = optionalText(src.stageNumber, 'payload.v17.stageNumber', 40)
  }
  if (src.visitDate !== undefined && src.visitDate !== null && src.visitDate !== '') {
    out.visitDate = optionalDate(src.visitDate, 'payload.v17.visitDate') ?? ''
  }
  if (src.projectCode !== undefined && src.projectCode !== null) {
    out.projectCode = optionalText(src.projectCode, 'payload.v17.projectCode', 80)
  }
  if (src.supervisorName !== undefined && src.supervisorName !== null) {
    out.supervisorName = optionalText(src.supervisorName, 'payload.v17.supervisorName', 120)
  }
  if (src.managerName !== undefined && src.managerName !== null) {
    out.managerName = optionalText(src.managerName, 'payload.v17.managerName', 120)
  }
  if (src.photoDensity === 4 || src.photoDensity === 8 || src.photoDensity === 12) {
    out.photoDensity = src.photoDensity
  } else if (src.photoDensity === 16) {
    out.photoDensity = 12
  }
  if (Array.isArray(src.finalReportPhotoKeys)) {
    const cleanKeys = src.finalReportPhotoKeys
      .slice(0, 300)
      .filter((k): k is string => typeof k === 'string')
      .map((k) => k.trim().slice(0, 120))
      .filter(Boolean)
    out.finalReportPhotoKeys = cleanKeys
  }
  if (typeof src.itemClosed === 'boolean') {
    out.itemClosed = src.itemClosed
  }
  if (typeof src.activeBatchId === 'string' && contextKeyPattern.test(src.activeBatchId.trim())) {
    out.activeBatchId = src.activeBatchId.trim()
  }

  if (src.customization !== undefined && src.customization !== null) {
    const custom = validateV17Customization(src.customization)
    if (custom) out.customization = custom
  }

  if (src.items !== undefined && src.items !== null) {
    out.items = validateV17ItemsMap(src.items, 'payload.v17.items')
  }

  if (src.matrices !== undefined && src.matrices !== null) {
    out.matrices = validateV17MatricesMap(src.matrices, 'payload.v17.matrices')
  }

  if (Array.isArray(src.fixedNotesChecked)) {
    out.fixedNotesChecked = src.fixedNotesChecked.slice(0, 20).map((v) => Boolean(v))
  }

  if (Array.isArray(src.batches)) {
    const seenIds = new Set<string>()
    const cleanBatches: V17BatchRecord[] = []
    for (const rawB of src.batches.slice(0, 30)) {
      if (!rawB || typeof rawB !== 'object' || Array.isArray(rawB)) continue
      const b = rawB as Record<string, unknown>
      const rawId = typeof b.id === 'string' ? b.id.trim() : ''
      const id = contextKeyPattern.test(rawId) && !seenIds.has(rawId)
        ? rawId
        : `batch_${cleanBatches.length + 1}`
      seenIds.add(id)
      const name = typeof b.name === 'string' && b.name.trim()
        ? b.name.trim().slice(0, 120)
        : `الدفعة ${cleanBatches.length + 1}`
      const date = typeof b.date === 'string' && datePattern.test(b.date.trim()) ? b.date.trim() : ''
      const description = typeof b.description === 'string' ? b.description.trim().slice(0, 160) : ''
      const supervisorName = typeof b.supervisorName === 'string' ? b.supervisorName.trim().slice(0, 120) : ''
      const status = b.status === 'completed' ? 'completed' : 'in_progress'
      const batch: V17BatchRecord = {
        id,
        name,
        date,
        ...(description ? { description } : {}),
        ...(supervisorName ? { supervisorName } : {}),
        status,
      }
      if (b.items !== undefined && b.items !== null) {
        batch.items = validateV17ItemsMap(b.items, `payload.v17.batches.${id}.items`)
      }
      if (b.matrices !== undefined && b.matrices !== null) {
        batch.matrices = validateV17MatricesMap(b.matrices, `payload.v17.batches.${id}.matrices`)
      }
      if (Array.isArray(b.fixedNotesChecked)) {
        batch.fixedNotesChecked = b.fixedNotesChecked.slice(0, 20).map((v) => Boolean(v))
      }
      if (typeof b.generalNotes === 'string' && b.generalNotes.trim()) {
        batch.generalNotes = b.generalNotes.slice(0, 4000)
      }
      if (b.photoCaptions && typeof b.photoCaptions === 'object' && !Array.isArray(b.photoCaptions)) {
        const cleanCaps: Record<string, string> = {}
        for (const [pk, pv] of Object.entries(b.photoCaptions as Record<string, unknown>)) {
          if (typeof pv === 'string' && pk.length <= 80) cleanCaps[pk] = pv.trim().slice(0, 200)
        }
        if (Object.keys(cleanCaps).length > 0) batch.photoCaptions = cleanCaps
      }
      if (Array.isArray(b.reportPhotoKeys)) {
        batch.reportPhotoKeys = b.reportPhotoKeys
          .slice(0, 300)
          .filter((k): k is string => typeof k === 'string')
          .map((k) => k.trim().slice(0, 120))
          .filter(Boolean)
      }
      cleanBatches.push(batch)
    }
    if (cleanBatches.length > 0) {
      out.batches = cleanBatches
    }
  }

  return out
}

function validatePayload(raw: unknown, schema: FormSchemaSnapshot): FormSubmissionPayload {
  if (raw === undefined || raw === null) return { contexts: {} }
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new ValidationError('payload: expected object')
  const obj = raw as Record<string, unknown>
  if (!obj.contexts || typeof obj.contexts !== 'object' || Array.isArray(obj.contexts)) {
    throw new ValidationError('payload.contexts: expected object')
  }

  const fieldTypes = new Map<string, FormFieldType>()
  for (const sec of schema.sections) {
    for (const f of sec.fields) fieldTypes.set(`${sec.key}.${f.key}`, f.type)
  }

  const contexts: FormSubmissionPayload['contexts'] = {}
  for (const [secKey, list] of Object.entries(obj.contexts as Record<string, unknown>)) {
    if (!keyPattern.test(secKey)) throw new ValidationError(`payload.contexts.${secKey}: invalid section key`)
    if (!Array.isArray(list)) throw new ValidationError(`payload.contexts.${secKey}: expected array`)
    const seenKeys = new Set<string>()
    contexts[secKey] = list.map((item, idx) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        throw new ValidationError(`payload.contexts.${secKey}[${idx}]: invalid instance`)
      }
      const inst = item as Record<string, unknown>
      const contextKey = typeof inst.contextKey === 'string' ? inst.contextKey.trim() : ''
      if (!contextKeyPattern.test(contextKey) || seenKeys.has(contextKey)) {
        throw new ValidationError(`payload.contexts.${secKey}[${idx}].contextKey: invalid or duplicate`)
      }
      seenKeys.add(contextKey)
      const label = text(inst.label, `payload.contexts.${secKey}[${idx}].label`, 120)
      if (!inst.values || typeof inst.values !== 'object' || Array.isArray(inst.values)) {
        throw new ValidationError(`payload.contexts.${secKey}[${idx}].values: expected object`)
      }
      const cleanValues: Record<string, string | number | boolean | null> = {}
      for (const [fk, val] of Object.entries(inst.values as Record<string, unknown>)) {
        if (!keyPattern.test(fk)) throw new ValidationError(`payload field key ${fk}: invalid`)
        if (val === null || val === undefined || val === '') {
          cleanValues[fk] = null
          continue
        }
        const declared = fieldTypes.get(`${secKey}.${fk}`)
        if (declared === 'status') {
          if (typeof val !== 'string' || !validInspectionStatuses.has(val)) {
            throw new ValidationError(`payload.${secKey}.${fk}: invalid status value`)
          }
          cleanValues[fk] = val
        } else if (declared === 'number') {
          if (typeof val === 'number') {
            if (!Number.isFinite(val)) throw new ValidationError(`payload.${secKey}.${fk}: non-finite number`)
            cleanValues[fk] = val
          } else if (typeof val === 'string') {
            const normalized = val
              .trim()
              .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
              .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
              .replaceAll('٫', '.')
              .replaceAll('٬', '')
              .replace(/,/g, '')
            if (!normalized) {
              cleanValues[fk] = null
              continue
            }
            const parsed = Number(normalized)
            if (!Number.isFinite(parsed)) throw new ValidationError(`payload.${secKey}.${fk}: invalid number`)
            cleanValues[fk] = parsed
          } else {
            throw new ValidationError(`payload.${secKey}.${fk}: invalid number`)
          }
        } else if (declared === 'boolean') {
          if (typeof val !== 'boolean') throw new ValidationError(`payload.${secKey}.${fk}: expected boolean`)
          cleanValues[fk] = val
        } else {
          if (typeof val === 'string') {
            if (val.length > 5000) throw new ValidationError(`payload.${secKey}.${fk}: text too long`)
            cleanValues[fk] = val
          } else if (typeof val === 'number') {
            if (!Number.isFinite(val)) throw new ValidationError(`payload.${secKey}.${fk}: non-finite number`)
            cleanValues[fk] = val
          } else if (typeof val === 'boolean') {
            cleanValues[fk] = val
          } else {
            throw new ValidationError(`payload.${secKey}.${fk}: unsupported value type`)
          }
        }
      }
      return { contextKey, label, values: cleanValues }
    })
  }

  const v17 = validateV17Payload(obj.v17)
  return v17 ? { contexts, v17 } : { contexts }
}

function validateCustomizationInput(raw: unknown): {
  hidden: boolean
  hiddenSectionKeys: string[]
  sectionOrder: string[]
  hiddenFieldKeys: string[]
  fieldLabelOverrides: Record<string, string>
  customFields: ProjectCustomFieldDefinition[]
} {
  const data = inputObject(raw, [
    'hidden',
    'hiddenSectionKeys',
    'sectionOrder',
    'hiddenFieldKeys',
    'fieldLabelOverrides',
    'customFields',
  ])
  const hidden = data.hidden === undefined ? false : data.hidden
  if (typeof hidden !== 'boolean') throw new ValidationError('hidden: expected boolean')

  const parseKeyArray = (val: unknown, name: string): string[] => {
    if (val === undefined) return []
    if (!Array.isArray(val)) throw new ValidationError(`${name}: expected array`)
    const out: string[] = []
    for (const item of val) {
      if (typeof item !== 'string' || !keyPattern.test(item.trim())) {
        throw new ValidationError(`${name}: invalid key`)
      }
      const k = item.trim()
      if (!out.includes(k)) out.push(k)
    }
    return out
  }

  const hiddenSectionKeys = parseKeyArray(data.hiddenSectionKeys, 'hiddenSectionKeys')
  const sectionOrder = parseKeyArray(data.sectionOrder, 'sectionOrder')
  const hiddenFieldKeys = parseKeyArray(data.hiddenFieldKeys, 'hiddenFieldKeys')

  const fieldLabelOverrides: Record<string, string> = {}
  if (data.fieldLabelOverrides !== undefined) {
    if (!data.fieldLabelOverrides || typeof data.fieldLabelOverrides !== 'object' || Array.isArray(data.fieldLabelOverrides)) {
      throw new ValidationError('fieldLabelOverrides: expected object')
    }
    for (const [k, v] of Object.entries(data.fieldLabelOverrides as Record<string, unknown>)) {
      if (!keyPattern.test(k)) throw new ValidationError(`fieldLabelOverrides.${k}: invalid key`)
      if (typeof v === 'string' && v.trim()) {
        if (v.trim().length > 200) throw new ValidationError(`fieldLabelOverrides.${k}: label too long`)
        fieldLabelOverrides[k] = v.trim()
      }
    }
  }

  const customFields: ProjectCustomFieldDefinition[] = []
  if (data.customFields !== undefined) {
    if (!Array.isArray(data.customFields)) throw new ValidationError('customFields: expected array')
    const seenCustom = new Set<string>()
    for (const item of data.customFields) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new ValidationError('customFields: invalid item')
      const cf = item as Record<string, unknown>
      const sectionKey = typeof cf.sectionKey === 'string' ? cf.sectionKey.trim() : ''
      const key = typeof cf.key === 'string' ? cf.key.trim() : ''
      if (!keyPattern.test(sectionKey) || !keyPattern.test(key) || seenCustom.has(`${sectionKey}.${key}`)) {
        throw new ValidationError('customFields: invalid or duplicate key')
      }
      seenCustom.add(`${sectionKey}.${key}`)
      const label = text(cf.label, 'customFields.label', 200)
      if (typeof cf.type !== 'string' || !validFieldTypes.includes(cf.type as FormFieldType)) {
        throw new ValidationError('customFields.type: invalid field type')
      }
      const unit = optionalText(cf.unit, 'customFields.unit', 40)
      const placeholder = optionalText(cf.placeholder, 'customFields.placeholder', 200)
      let options: string[] | undefined
      if (cf.options !== undefined) {
        if (!Array.isArray(cf.options) || cf.options.some((o) => typeof o !== 'string' || !o.trim())) {
          throw new ValidationError('customFields.options: invalid')
        }
        options = cf.options.map((o) => o.trim())
      }
      customFields.push({
        sectionKey,
        key,
        label,
        type: cf.type as FormFieldType,
        ...(unit ? { unit } : {}),
        ...(placeholder ? { placeholder } : {}),
        ...(options ? { options } : {}),
      })
    }
  }

  return { hidden, hiddenSectionKeys, sectionOrder, hiddenFieldKeys, fieldLabelOverrides, customFields }
}

async function assertCanReadProject(db: PoolClient, projectId: string): Promise<void> {
  const res = await db.query<{ exists: boolean; allowed: boolean }>(
    'SELECT EXISTS(SELECT 1 FROM app.projects WHERE id=$1) AS exists, internal.can_read($1) AS allowed',
    [projectId],
  )
  if (!res.rows[0]?.allowed) {
    if (res.rows[0]?.exists) throw new ForbiddenError('Permission denied')
    throw new NotFoundError('Project not found')
  }
}

async function selectSubmissionAttachments(db: PoolClient, projectId: string, submissionId: string): Promise<AttachmentRecord[]> {
  const rows = await db.query<{
    id: string
    projectId: string
    visitId: string | null
    observationId: string | null
    formSubmissionId: string | null
    formFieldKey: string | null
    formContextKey: string | null
    scopeType: AttachmentScope
    photoRole: AttachmentRecord['photoRole']
    mediaType: AllowedImageMediaType
    byteSize: string | number
    originalFilename: string | null
    caption: string | null
    createdBy: string
    createdByName: string
    createdAt: Date | string
    canEdit: boolean
  }>(
    `SELECT a.id, a.project_id AS "projectId", a.visit_id AS "visitId", a.observation_id AS "observationId",
      a.form_submission_id AS "formSubmissionId", a.form_field_key AS "formFieldKey", a.form_context_key AS "formContextKey",
      a.scope_type AS "scopeType", a.photo_role AS "photoRole", a.media_type AS "mediaType", a.byte_size AS "byteSize",
      a.original_filename AS "originalFilename", a.caption, a.created_by AS "createdBy",
      a.created_by_name AS "createdByName", a.created_at AS "createdAt",
      internal.edits_form_submission(a.form_submission_id) AS "canEdit"
     FROM app.attachments a
     WHERE a.project_id=$1 AND a.form_submission_id=$2 AND a.archived_at IS NULL
     ORDER BY a.created_at ASC, a.id ASC`,
    [projectId, submissionId],
  )
  return rows.rows.map((r) => ({
    id: r.id,
    projectId: r.projectId,
    visitId: r.visitId,
    observationId: r.observationId,
    formSubmissionId: r.formSubmissionId,
    formFieldKey: r.formFieldKey,
    formContextKey: r.formContextKey,
    scopeType: r.scopeType,
    photoRole: r.photoRole ?? 'general',
    mediaType: r.mediaType,
    byteSize: Number(r.byteSize),
    originalFilename: r.originalFilename,
    caption: r.caption,
    createdBy: r.createdBy,
    createdByName: r.createdByName,
    createdAt: toIso(r.createdAt),
    canEdit: r.canEdit,
  }))
}

async function selectSingleSubmission(db: PoolClient, projectId: string, submissionId: string): Promise<FormSubmissionRecord | undefined> {
  const res = await db.query<{
    id: string
    projectId: string
    templateId: string
    templateCode: string
    templateTitle: string
    categoryCode: EngineeringFormCategoryCode
    categoryLabel: string
    templateVersionId: string
    templateVersion: number
    schemaSnapshot: FormSchemaSnapshot
    visitId: string | null
    title: string
    stageName: string
    stageStartDate: Date | string | null
    stageEndDate: Date | string | null
    status: FormSubmissionStatus
    payload: FormSubmissionPayload
    generalNotes: string
    createdBy: string
    createdByName: string
    createdAt: Date | string
    updatedAt: Date | string
    ownerUserId: string | null
    ownerName: string
    claimedAt: Date | string | null
    isLocked: boolean
    approvedBy: string | null
    approvedByName: string
    approvedAt: Date | string | null
    rafidTransferredAt: Date | string | null
    rafidTransferredBy: string | null
    rafidTransferredByName: string
    canEdit: boolean
    isDeptManager: boolean
    isOwner: boolean
  }>(
    `SELECT s.id, s.project_id AS "projectId", s.template_id AS "templateId", s.template_code AS "templateCode",
      t.title AS "templateTitle", t.category_code AS "categoryCode", t.category_label AS "categoryLabel",
      s.template_version_id AS "templateVersionId", s.template_version AS "templateVersion",
      v.schema_snapshot AS "schemaSnapshot", s.visit_id AS "visitId", s.title, s.stage_name AS "stageName",
      s.stage_start_date AS "stageStartDate", s.stage_end_date AS "stageEndDate", s.status,
      s.payload, s.general_notes AS "generalNotes", s.created_by AS "createdBy",
      s.created_by_name AS "createdByName", s.created_at AS "createdAt", s.updated_at AS "updatedAt",
      s.owner_user_id AS "ownerUserId", s.owner_name AS "ownerName", s.claimed_at AS "claimedAt",
      s.is_locked AS "isLocked", s.approved_by AS "approvedBy", s.approved_by_name AS "approvedByName",
      s.approved_at AS "approvedAt", s.rafid_transferred_at AS "rafidTransferredAt",
      s.rafid_transferred_by AS "rafidTransferredBy", s.rafid_transferred_by_name AS "rafidTransferredByName",
      internal.edits_form_submission(s.id) AS "canEdit",
      internal.is_projects_dept_manager() AS "isDeptManager",
      (s.owner_user_id IS NOT NULL AND s.owner_user_id = internal.actor()) AS "isOwner"
     FROM app.engineering_form_submissions s
     JOIN app.engineering_form_templates t ON t.id = s.template_id
     JOIN app.engineering_form_template_versions v ON v.id = s.template_version_id
     WHERE s.project_id=$1 AND s.id=$2 AND s.archived_at IS NULL`,
    [projectId, submissionId],
  )
  const row = res.rows[0]
  if (!row) return undefined
  const attachments = await selectSubmissionAttachments(db, projectId, submissionId)
  const v17 = getV17FormByCode(row.templateCode)
  const canManageOwnership = row.isDeptManager === true
  const canReleaseOwnership =
    Boolean(row.ownerUserId) && (canManageOwnership || (row.isOwner === true && !row.isLocked))
  const canDelete = !row.isLocked && (canManageOwnership || row.isOwner === true)
  return {
    id: row.id,
    projectId: row.projectId,
    templateId: row.templateId,
    templateCode: row.templateCode,
    templateTitle: v17?.title ?? row.templateTitle,
    categoryCode: v17 ? mapPortalStageToCategoryCode(v17.portalStage) : row.categoryCode,
    categoryLabel: v17?.portalStageName ?? row.categoryLabel,
    templateVersionId: row.templateVersionId,
    templateVersion: row.templateVersion,
    schemaSnapshot: row.schemaSnapshot,
    visitId: row.visitId,
    title: row.title,
    stageName: row.stageName,
    stageStartDate: toDateStr(row.stageStartDate),
    stageEndDate: toDateStr(row.stageEndDate),
    status: row.status,
    payload: row.payload,
    generalNotes: row.generalNotes,
    createdBy: row.createdBy,
    createdByName: row.createdByName,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt),
    ownerUserId: row.ownerUserId,
    ownerName: row.ownerName || '',
    claimedAt: row.claimedAt ? toIso(row.claimedAt) : null,
    isLocked: row.isLocked === true,
    approvedBy: row.approvedBy,
    approvedByName: row.approvedByName || '',
    approvedAt: row.approvedAt ? toIso(row.approvedAt) : null,
    rafidTransferredAt: row.rafidTransferredAt ? toIso(row.rafidTransferredAt) : null,
    rafidTransferredBy: row.rafidTransferredBy,
    rafidTransferredByName: row.rafidTransferredByName || '',
    canEdit: row.canEdit,
    canManageOwnership,
    canReleaseOwnership,
    canDelete,
    attachments,
  }
}

export class FormsService {
  private readonly pool: Pool

  constructor(pool: Pool) {
    this.pool = pool
  }

  async listProjectCatalog(session: TrustedSession, projectId: string): Promise<ProjectFormsCatalogResponse> {
    const pid = uuid(projectId, 'projectId')
    return withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      const perms = await db.query<{ canManage: boolean; isAdmin: boolean }>(
        "SELECT internal.manages($1) AS \"canManage\", internal.has_role('system_admin') AS \"isAdmin\"",
        [pid],
      )

      const templateRows = await db.query<{
        id: string
        code: string
        formNumber: number
        title: string
        categoryCode: EngineeringFormCategoryCode
        categoryLabel: string
        description: string
        projectId: string | null
        activeVersion: number
        activeVersionId: string
        schemaSnapshot: FormSchemaSnapshot
        submissionCount: string | number
        latestSubmissionAt: Date | string | null
        hiddenInProject: boolean
        hasCustomization: boolean
        v17Customization: V17FormCustomization | null
      }>(
        `SELECT t.id, t.code, t.form_number AS "formNumber", t.title, t.category_code AS "categoryCode",
          t.category_label AS "categoryLabel", t.description, t.project_id AS "projectId",
          t.active_version AS "activeVersion", v.id AS "activeVersionId", v.schema_snapshot AS "schemaSnapshot",
          COALESCE(sub.cnt, 0) AS "submissionCount", sub.latest_at AS "latestSubmissionAt",
          COALESCE(c.hidden, false) AS "hiddenInProject",
          (c.id IS NOT NULL) AS "hasCustomization",
          c.v17_customization AS "v17Customization"
         FROM app.engineering_form_templates t
         JOIN app.engineering_form_template_versions v ON v.template_id = t.id AND v.version = t.active_version
         LEFT JOIN app.project_form_customizations c ON c.project_id = $1 AND c.template_id = t.id
         LEFT JOIN (
           SELECT template_id, count(*) AS cnt, max(updated_at) AS latest_at
           FROM app.engineering_form_submissions
           WHERE project_id = $1 AND archived_at IS NULL
           GROUP BY template_id
         ) sub ON sub.template_id = t.id
         WHERE t.archived_at IS NULL AND (t.project_id IS NULL OR t.project_id = $1)
         ORDER BY t.form_number ASC, t.code ASC`,
        [pid],
      )

      const templates: FormTemplateSummary[] = templateRows.rows.map((r) => {
        const baseV17 = getV17FormByCode(r.code)
        const v17 = baseV17 ? applyV17Customization(baseV17, r.v17Customization) : undefined
        const sections = r.schemaSnapshot?.sections ?? []
        const legacyFieldCount = sections.reduce((sum, sec) => sum + (sec.fields?.length ?? 0), 0)
        const v17SectionCount = v17
          ? v17.layout === 'zone_matrix'
            ? (v17.matrices?.length ?? 0)
            : (v17.sections?.length ?? 0)
          : sections.length
        return {
          id: r.id,
          code: r.code,
          formNumber: r.formNumber,
          title: v17?.title ?? r.title,
          categoryCode: v17 ? mapPortalStageToCategoryCode(v17.portalStage) : r.categoryCode,
          categoryLabel: v17?.portalStageName ?? r.categoryLabel,
          description: v17 ? `${v17.portalStageName} · وزن ${v17.weight.toFixed(1)}%` : r.description,
          projectId: r.projectId,
          activeVersion: r.activeVersion,
          activeVersionId: r.activeVersionId,
          sectionCount: v17SectionCount,
          fieldCount: v17?.itemCount ?? legacyFieldCount,
          hasRepeatableSections: sections.some((s) => s.repeatable),
          submissionCount: Number(r.submissionCount),
          latestSubmissionAt: r.latestSubmissionAt ? toIso(r.latestSubmissionAt) : null,
          hiddenInProject: r.hiddenInProject,
          hasCustomization: r.hasCustomization,
          v17TitleOverride: r.v17Customization?.titleOverride ?? null,
          ...(v17
            ? {
                weight: v17.weight,
                portalStage: v17.portalStage,
                portalStageName: v17.portalStageName,
                layout: v17.layout,
                itemCount: v17.itemCount,
                subGroup: v17.subGroup,
              }
            : {}),
        }
      })

      const subRows = await db.query<{
        id: string
        templateId: string
        templateCode: string
        templateTitle: string
        templateVersion: number
        title: string
        stageName: string
        status: FormSubmissionStatus
        visitId: string | null
        payload: FormSubmissionPayload
        createdByName: string
        createdAt: Date | string
        updatedAt: Date | string
        ownerUserId: string | null
        ownerName: string
        claimedAt: Date | string | null
        isLocked: boolean
        approvedByName: string
        approvedAt: Date | string | null
        rafidTransferredAt: Date | string | null
        rafidTransferredByName: string
        attachmentCount: string | number
        canEdit: boolean
      }>(
        `SELECT s.id, s.template_id AS "templateId", s.template_code AS "templateCode", t.title AS "templateTitle",
          s.template_version AS "templateVersion", s.title, s.stage_name AS "stageName", s.status,
          s.visit_id AS "visitId", s.payload, s.created_by_name AS "createdByName",
          s.created_at AS "createdAt", s.updated_at AS "updatedAt",
          s.owner_user_id AS "ownerUserId", s.owner_name AS "ownerName", s.claimed_at AS "claimedAt",
          s.is_locked AS "isLocked", s.approved_by_name AS "approvedByName", s.approved_at AS "approvedAt",
          s.rafid_transferred_at AS "rafidTransferredAt", s.rafid_transferred_by_name AS "rafidTransferredByName",
          COALESCE(att.cnt, 0) AS "attachmentCount",
          internal.edits_form_submission(s.id) AS "canEdit"
         FROM app.engineering_form_submissions s
         JOIN app.engineering_form_templates t ON t.id = s.template_id
         LEFT JOIN (
           SELECT form_submission_id, count(*) AS cnt
           FROM app.attachments
           WHERE project_id = $1 AND archived_at IS NULL AND form_submission_id IS NOT NULL
           GROUP BY form_submission_id
         ) att ON att.form_submission_id = s.id
         WHERE s.project_id = $1 AND s.archived_at IS NULL
         ORDER BY s.updated_at DESC, s.created_at DESC`,
        [pid],
      )

      return {
        templates,
        submissions: subRows.rows.map((r) => {
          const v17 = getV17FormByCode(r.templateCode)
          const progress = computeV17SubmissionProgress(
            v17 ? applyV17Customization(v17, r.payload?.v17?.customization) : v17,
            r.payload,
          )
          const batchInfo = summarizeV17Batches(r.templateCode, r.payload, r.status)
          return {
            id: r.id,
            templateId: r.templateId,
            templateCode: r.templateCode,
            templateTitle: v17?.title ?? r.templateTitle,
            templateVersion: r.templateVersion,
            title: r.title,
            stageName: r.stageName,
            status: r.status,
            visitId: r.visitId,
            createdByName: r.createdByName,
            createdAt: toIso(r.createdAt),
            updatedAt: toIso(r.updatedAt),
            ownerUserId: r.ownerUserId,
            ownerName: r.ownerName || '',
            claimedAt: r.claimedAt ? toIso(r.claimedAt) : null,
            isLocked: r.isLocked === true,
            approvedByName: r.approvedByName || '',
            approvedAt: r.approvedAt ? toIso(r.approvedAt) : null,
            rafidTransferredAt: r.rafidTransferredAt ? toIso(r.rafidTransferredAt) : null,
            rafidTransferredByName: r.rafidTransferredByName || '',
            attachmentCount: Number(r.attachmentCount),
            canEdit: r.canEdit,
            completedItemsCount: progress.completedItems,
            totalItemsCount: progress.totalItems,
            totalBatches: batchInfo.totalBatches,
            completedBatches: batchInfo.completedBatches,
            itemClosed: batchInfo.itemClosed,
            activeBatchName: batchInfo.activeBatchName,
          }
        }),
        canManageCustomization: perms.rows[0]?.canManage === true,
        isSystemAdmin: perms.rows[0]?.isAdmin === true,
      }
    })
  }

  async getTemplateDetail(session: TrustedSession, projectId: string, templateId: string): Promise<FormTemplateDetail> {
    const pid = uuid(projectId, 'projectId')
    const tid = uuid(templateId, 'templateId')
    return withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      const res = await db.query<{
        id: string
        code: string
        formNumber: number
        title: string
        categoryCode: EngineeringFormCategoryCode
        categoryLabel: string
        description: string
        projectId: string | null
        activeVersion: number
        activeVersionId: string
        schemaSnapshot: FormSchemaSnapshot
        submissionCount: string | number
        latestSubmissionAt: Date | string | null
      }>(
        `SELECT t.id, t.code, t.form_number AS "formNumber", t.title, t.category_code AS "categoryCode",
          t.category_label AS "categoryLabel", t.description, t.project_id AS "projectId",
          t.active_version AS "activeVersion", v.id AS "activeVersionId", v.schema_snapshot AS "schemaSnapshot",
          (SELECT count(*) FROM app.engineering_form_submissions s WHERE s.project_id=$1 AND s.template_id=t.id AND s.archived_at IS NULL) AS "submissionCount",
          (SELECT max(updated_at) FROM app.engineering_form_submissions s WHERE s.project_id=$1 AND s.template_id=t.id AND s.archived_at IS NULL) AS "latestSubmissionAt"
         FROM app.engineering_form_templates t
         JOIN app.engineering_form_template_versions v ON v.template_id = t.id AND v.version = t.active_version
         WHERE t.id = $2 AND t.archived_at IS NULL AND (t.project_id IS NULL OR t.project_id = $1)`,
        [pid, tid],
      )
      const row = res.rows[0]
      if (!row) throw new NotFoundError('Form template not found')

      const custRes = await db.query<{
        hidden: boolean
        hiddenSectionKeys: string[]
        sectionOrder: string[]
        hiddenFieldKeys: string[]
        fieldLabelOverrides: Record<string, string>
        customFields: ProjectCustomFieldDefinition[]
        v17Customization: V17FormCustomization | null
        updatedByName: string
        updatedAt: Date | string
      }>(
        `SELECT hidden, hidden_section_keys AS "hiddenSectionKeys", section_order AS "sectionOrder",
          hidden_field_keys AS "hiddenFieldKeys", field_label_overrides AS "fieldLabelOverrides",
          custom_fields AS "customFields", v17_customization AS "v17Customization",
          updated_by_name AS "updatedByName", updated_at AS "updatedAt"
         FROM app.project_form_customizations
         WHERE project_id=$1 AND template_id=$2`,
        [pid, tid],
      )
      const custRow = custRes.rows[0]
      const customization: ProjectFormCustomization | null = custRow
        ? {
            projectId: pid,
            templateId: tid,
            hidden: custRow.hidden,
            hiddenSectionKeys: custRow.hiddenSectionKeys,
            sectionOrder: custRow.sectionOrder,
            hiddenFieldKeys: custRow.hiddenFieldKeys,
            fieldLabelOverrides: custRow.fieldLabelOverrides,
            customFields: custRow.customFields,
            v17Customization: custRow.v17Customization ?? null,
            updatedByName: custRow.updatedByName,
            updatedAt: toIso(custRow.updatedAt),
          }
        : null

      const versionsRes = await db.query<{
        id: string
        version: number
        changeNote: string
        createdByName: string
        createdAt: Date | string
      }>(
        `SELECT id, version, change_note AS "changeNote", created_by_name AS "createdByName", created_at AS "createdAt"
         FROM app.engineering_form_template_versions
         WHERE template_id=$1
         ORDER BY version DESC`,
        [tid],
      )

      const v17 = getV17FormByCode(row.code)
      const sections = row.schemaSnapshot?.sections ?? []
      const v17SectionCount = v17
        ? v17.layout === 'zone_matrix'
          ? (v17.matrices?.length ?? 0)
          : (v17.sections?.length ?? 0)
        : sections.length
      return {
        id: row.id,
        code: row.code,
        formNumber: row.formNumber,
        title: v17?.title ?? row.title,
        categoryCode: v17 ? mapPortalStageToCategoryCode(v17.portalStage) : row.categoryCode,
        categoryLabel: v17?.portalStageName ?? row.categoryLabel,
        description: v17 ? `${v17.portalStageName} · وزن ${v17.weight.toFixed(1)}%` : row.description,
        projectId: row.projectId,
        activeVersion: row.activeVersion,
        activeVersionId: row.activeVersionId,
        sectionCount: v17SectionCount,
        fieldCount: v17?.itemCount ?? sections.reduce((sum, s) => sum + s.fields.length, 0),
        hasRepeatableSections: sections.some((s) => s.repeatable),
        submissionCount: Number(row.submissionCount),
        latestSubmissionAt: row.latestSubmissionAt ? toIso(row.latestSubmissionAt) : null,
        hiddenInProject: customization?.hidden ?? false,
        hasCustomization: customization !== null,
        ...(v17
          ? {
              weight: v17.weight,
              portalStage: v17.portalStage,
              portalStageName: v17.portalStageName,
              layout: v17.layout,
              itemCount: v17.itemCount,
              subGroup: v17.subGroup,
            }
          : {}),
        schema: row.schemaSnapshot,
        customization,
        versions: versionsRes.rows.map((v) => ({
          id: v.id,
          version: v.version,
          changeNote: v.changeNote,
          createdByName: v.createdByName,
          createdAt: toIso(v.createdAt),
        })),
      }
    })
  }

  async updateProjectCustomization(
    session: TrustedSession,
    projectId: string,
    templateId: string,
    input: unknown,
  ): Promise<ProjectFormCustomization> {
    const pid = uuid(projectId, 'projectId')
    const tid = uuid(templateId, 'templateId')
    const clean = validateCustomizationInput(input)

    return withActor(this.pool, session, async (db) => {
      const check = await db.query<{ exists: boolean; canManage: boolean }>(
        'SELECT EXISTS(SELECT 1 FROM app.projects WHERE id=$1) AS exists, internal.manages($1) AS "canManage"',
        [pid],
      )
      if (!check.rows[0]?.exists) throw new NotFoundError('Project not found')
      requirePermission(check.rows[0]?.canManage === true)

      const tmpl = await db.query<{ id: string }>(
        'SELECT id FROM app.engineering_form_templates WHERE id=$1 AND archived_at IS NULL AND (project_id IS NULL OR project_id=$2)',
        [tid, pid],
      )
      if (!tmpl.rows[0]) throw new NotFoundError('Form template not found')

      const upserted = await db.query<{
        hidden: boolean
        hiddenSectionKeys: string[]
        sectionOrder: string[]
        hiddenFieldKeys: string[]
        fieldLabelOverrides: Record<string, string>
        customFields: ProjectCustomFieldDefinition[]
        updatedByName: string
        updatedAt: Date | string
      }>(
        `INSERT INTO app.project_form_customizations(
          project_id, template_id, hidden, hidden_section_keys, section_order,
          hidden_field_keys, field_label_overrides, custom_fields, updated_by
         )
         VALUES($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb, internal.actor())
         ON CONFLICT (project_id, template_id) DO UPDATE SET
          hidden = EXCLUDED.hidden,
          hidden_section_keys = EXCLUDED.hidden_section_keys,
          section_order = EXCLUDED.section_order,
          hidden_field_keys = EXCLUDED.hidden_field_keys,
          field_label_overrides = EXCLUDED.field_label_overrides,
          custom_fields = EXCLUDED.custom_fields,
          updated_by = internal.actor()
         RETURNING hidden, hidden_section_keys AS "hiddenSectionKeys", section_order AS "sectionOrder",
          hidden_field_keys AS "hiddenFieldKeys", field_label_overrides AS "fieldLabelOverrides",
          custom_fields AS "customFields", updated_by_name AS "updatedByName", updated_at AS "updatedAt"`,
        [
          pid,
          tid,
          clean.hidden,
          JSON.stringify(clean.hiddenSectionKeys),
          JSON.stringify(clean.sectionOrder),
          JSON.stringify(clean.hiddenFieldKeys),
          JSON.stringify(clean.fieldLabelOverrides),
          JSON.stringify(clean.customFields),
        ],
      )
      const r = upserted.rows[0]!
      return {
        projectId: pid,
        templateId: tid,
        hidden: r.hidden,
        hiddenSectionKeys: r.hiddenSectionKeys,
        sectionOrder: r.sectionOrder,
        hiddenFieldKeys: r.hiddenFieldKeys,
        fieldLabelOverrides: r.fieldLabelOverrides,
        customFields: r.customFields,
        updatedByName: r.updatedByName,
        updatedAt: toIso(r.updatedAt),
      }
    })
  }

  async createTemplateVersion(
    session: TrustedSession,
    templateId: string,
    input: unknown,
  ): Promise<{ id: string; templateId: string; version: number; changeNote: string; schema: FormSchemaSnapshot }> {
    const tid = uuid(templateId, 'templateId')
    const data = inputObject(input, ['schema', 'changeNote', 'title', 'description'])
    const schema = validateSchemaSnapshot(data.schema)
    const changeNote = optionalText(data.changeNote, 'changeNote', 500)
    const newTitle = data.title !== undefined ? text(data.title, 'title', 200) : undefined
    const newDesc = data.description !== undefined ? optionalText(data.description, 'description', 1000) : undefined

    return withActor(this.pool, session, async (db) => {
      const tmpl = await db.query<{
        id: string
        projectId: string | null
        canEditGlobal: boolean
        canEditProject: boolean
      }>(
        `SELECT id, project_id AS "projectId",
          internal.has_role('system_admin') AS "canEditGlobal",
          CASE WHEN project_id IS NOT NULL THEN internal.manages(project_id) ELSE false END AS "canEditProject"
         FROM app.engineering_form_templates
         WHERE id=$1 AND archived_at IS NULL`,
        [tid],
      )
      const row = tmpl.rows[0]
      if (!row) throw new NotFoundError('Form template not found')
      const allowed = row.projectId === null ? row.canEditGlobal : row.canEditProject
      requirePermission(allowed)

      const locked = await db.query<{ activeVersion: number }>(
        'SELECT active_version AS "activeVersion" FROM app.engineering_form_templates WHERE id=$1 FOR UPDATE',
        [tid],
      )
      const nextVersion = locked.rows[0]!.activeVersion + 1
      const inserted = await db.query<{ id: string }>(
        `INSERT INTO app.engineering_form_template_versions(template_id, version, schema_snapshot, change_note, created_by)
         VALUES($1, $2, $3::jsonb, $4, internal.actor())
         RETURNING id`,
        [tid, nextVersion, JSON.stringify(schema), changeNote],
      )
      await db.query(
        `UPDATE app.engineering_form_templates
         SET active_version=$2,
             title=COALESCE($3, title),
             description=COALESCE($4, description)
         WHERE id=$1`,
        [tid, nextVersion, newTitle ?? null, newDesc ?? null],
      )
      return {
        id: inserted.rows[0]!.id,
        templateId: tid,
        version: nextVersion,
        changeNote,
        schema,
      }
    })
  }

  async createSubmission(
    session: TrustedSession,
    projectId: string,
    input: unknown,
  ): Promise<{ submission: FormSubmissionRecord; deduplicated: boolean }> {
    const pid = uuid(projectId, 'projectId')
    const data = inputObject(input, [
      'templateId',
      'visitId',
      'title',
      'stageName',
      'stageStartDate',
      'stageEndDate',
      'status',
      'payload',
      'generalNotes',
      'clientRequestId',
    ])
    const templateId = uuid(data.templateId, 'templateId')
    const visitId = data.visitId === undefined || data.visitId === null || data.visitId === '' ? null : uuid(data.visitId, 'visitId')
    const title = optionalText(data.title, 'title', 200)
    const stageName = optionalText(data.stageName, 'stageName', 200)
    const stageStartDate = optionalDate(data.stageStartDate, 'stageStartDate')
    const stageEndDate = optionalDate(data.stageEndDate, 'stageEndDate')
    const status: FormSubmissionStatus =
      data.status === undefined
        ? 'draft'
        : typeof data.status === 'string' && validStatuses.includes(data.status as FormSubmissionStatus)
          ? (data.status as FormSubmissionStatus)
          : (() => {
              throw new ValidationError('status: invalid submission status')
            })()
    const generalNotes = optionalText(data.generalNotes, 'generalNotes', 10000)
    const clientRequestId =
      data.clientRequestId === undefined || data.clientRequestId === null || data.clientRequestId === ''
        ? null
        : uuid(data.clientRequestId, 'clientRequestId')

    return withActor(this.pool, session, async (db) => {
      const mem = await db.query<{ allowed: boolean }>('SELECT internal.member_of($1) AS allowed', [pid])
      requirePermission(mem.rows[0]?.allowed === true)

      if (clientRequestId) {
        const hit = await db.query<{ id: string }>(
          'SELECT id FROM app.engineering_form_submissions WHERE project_id=$1 AND created_by=internal.actor() AND client_request_id=$2',
          [pid, clientRequestId],
        )
        if (hit.rows[0]) {
          const existing = await selectSingleSubmission(db, pid, hit.rows[0].id)
          if (existing) return { submission: existing, deduplicated: true }
        }
      }

      const tmplRes = await db.query<{
        id: string
        code: string
        activeVersion: number
        versionId: string
        schemaSnapshot: FormSchemaSnapshot
      }>(
        `SELECT t.id, t.code, t.active_version AS "activeVersion", v.id AS "versionId", v.schema_snapshot AS "schemaSnapshot"
         FROM app.engineering_form_templates t
         JOIN app.engineering_form_template_versions v ON v.template_id = t.id AND v.version = t.active_version
         WHERE t.id=$1 AND t.archived_at IS NULL AND (t.project_id IS NULL OR t.project_id=$2)`,
        [templateId, pid],
      )
      const tmpl = tmplRes.rows[0]
      if (!tmpl) throw new NotFoundError('Form template not found')

      if (visitId) {
        const vCheck = await db.query('SELECT 1 FROM app.visits WHERE project_id=$1 AND id=$2', [pid, visitId])
        if (vCheck.rowCount !== 1) throw new ValidationError('visitId: visit does not belong to project')
      }

      const cleanPayload = validatePayload(data.payload, tmpl.schemaSnapshot)
      const actorRow = await db.query<{ name: string }>('SELECT display_name AS name FROM app.users WHERE id = internal.actor()')
      const actorName = actorRow.rows[0]?.name ?? ''
      const lockOnCreate = status === 'completed'

      const inserted = await db.query<{ id: string }>(
        `INSERT INTO app.engineering_form_submissions(
          project_id, template_id, template_code, template_version_id, template_version,
          visit_id, title, stage_name, stage_start_date, stage_end_date,
          status, payload, general_notes, client_request_id,
          owner_user_id, owner_name, claimed_at,
          is_locked, approved_by, approved_by_name, approved_at
         )
         VALUES(
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14,
          internal.actor(), $15, clock_timestamp(),
          $16, CASE WHEN $16 THEN internal.actor() ELSE NULL END, CASE WHEN $16 THEN $15 ELSE '' END, CASE WHEN $16 THEN clock_timestamp() ELSE NULL END
         )
         RETURNING id`,
        [
          pid,
          tmpl.id,
          tmpl.code,
          tmpl.versionId,
          tmpl.activeVersion,
          visitId,
          title,
          stageName,
          stageStartDate,
          stageEndDate,
          status,
          JSON.stringify(cleanPayload),
          generalNotes,
          clientRequestId,
          actorName,
          lockOnCreate,
        ],
      )
      const submission = (await selectSingleSubmission(db, pid, inserted.rows[0]!.id))!
      return { submission, deduplicated: false }
    })
  }

  async getSubmission(session: TrustedSession, projectId: string, submissionId: string): Promise<FormSubmissionRecord> {
    const pid = uuid(projectId, 'projectId')
    const sid = uuid(submissionId, 'submissionId')
    return withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, pid)
      const submission = await selectSingleSubmission(db, pid, sid)
      if (!submission) throw new NotFoundError('Form submission not found')
      return submission
    })
  }

  async updateSubmission(
    session: TrustedSession,
    projectId: string,
    submissionId: string,
    input: unknown,
  ): Promise<FormSubmissionRecord> {
    const pid = uuid(projectId, 'projectId')
    const sid = uuid(submissionId, 'submissionId')
    const data = inputObject(input, [
      'visitId',
      'title',
      'stageName',
      'stageStartDate',
      'stageEndDate',
      'status',
      'payload',
      'generalNotes',
    ])
    if (Object.keys(data).length === 0) throw new ValidationError('At least one field is required')

    const hasVisit = Object.prototype.hasOwnProperty.call(data, 'visitId')
    const visitId = hasVisit
      ? data.visitId === null || data.visitId === ''
        ? null
        : uuid(data.visitId, 'visitId')
      : undefined
    const title = data.title !== undefined ? optionalText(data.title, 'title', 200) : undefined
    const stageName = data.stageName !== undefined ? optionalText(data.stageName, 'stageName', 200) : undefined
    const hasStart = Object.prototype.hasOwnProperty.call(data, 'stageStartDate')
    const stageStartDate = hasStart ? optionalDate(data.stageStartDate, 'stageStartDate') : undefined
    const hasEnd = Object.prototype.hasOwnProperty.call(data, 'stageEndDate')
    const stageEndDate = hasEnd ? optionalDate(data.stageEndDate, 'stageEndDate') : undefined
    const status =
      data.status === undefined
        ? undefined
        : typeof data.status === 'string' && validStatuses.includes(data.status as FormSubmissionStatus)
          ? (data.status as FormSubmissionStatus)
          : (() => {
              throw new ValidationError('status: invalid submission status')
            })()
    const generalNotes = data.generalNotes !== undefined ? optionalText(data.generalNotes, 'generalNotes', 10000) : undefined

    return withActor(this.pool, session, async (db) => {
      const check = await db.query<{
        exists: boolean
        allowed: boolean
        isLocked: boolean
        ownerUserId: string | null
        ownerName: string
        isDeptManager: boolean
        actorName: string
        schemaSnapshot: FormSchemaSnapshot
      }>(
        `SELECT true AS exists,
                internal.edits_form_submission(s.id) AS allowed,
                s.is_locked AS "isLocked",
                s.owner_user_id AS "ownerUserId",
                s.owner_name AS "ownerName",
                internal.is_projects_dept_manager() AS "isDeptManager",
                COALESCE((SELECT display_name FROM app.users WHERE id = internal.actor()), '') AS "actorName",
                v.schema_snapshot AS "schemaSnapshot"
         FROM app.engineering_form_submissions s
         JOIN app.engineering_form_template_versions v ON v.id = s.template_version_id
         WHERE s.project_id=$1 AND s.id=$2 AND s.archived_at IS NULL`,
        [pid, sid],
      )
      const row = check.rows[0]
      if (!row) throw new NotFoundError('Form submission not found')

      if (row.isLocked) {
        throw new FormConflictError(
          'FORM_LOCKED',
          'هذه الاستمارة معتمدة ومقفولة ولا يمكن تعديلها إلا بعد فك القفل من مدير القسم.',
        )
      }
      if (row.ownerUserId && row.ownerUserId !== session.userId && !row.isDeptManager) {
        const who = row.ownerName || 'مشرف آخر'
        throw new FormConflictError(
          'FORM_OWNED_BY_OTHER',
          `هذه الاستمارة مستلَمة حاليًا بواسطة ${who}. لا يمكن تعديلها إلا بعد إتاحتها أو تحويل ملكيتها.`,
        )
      }
      requirePermission(row.allowed === true)

      if (hasVisit && visitId) {
        const vCheck = await db.query('SELECT 1 FROM app.visits WHERE project_id=$1 AND id=$2', [pid, visitId])
        if (vCheck.rowCount !== 1) throw new ValidationError('visitId: visit does not belong to project')
      }

      const sets: string[] = []
      const params: unknown[] = [pid, sid]
      const add = (col: string, val: unknown, cast = '') => {
        params.push(val)
        sets.push(`${col}=$${params.length}${cast}`)
      }
      if (hasVisit) add('visit_id', visitId ?? null)
      if (title !== undefined) add('title', title)
      if (stageName !== undefined) add('stage_name', stageName)
      if (hasStart) add('stage_start_date', stageStartDate ?? null)
      if (hasEnd) add('stage_end_date', stageEndDate ?? null)
      if (status !== undefined) {
        add('status', status)
        if (status === 'completed') {
          sets.push('is_locked=true')
          sets.push('approved_by=internal.actor()')
          add('approved_by_name', row.actorName)
          sets.push('approved_at=clock_timestamp()')
        }
      }
      if (data.payload !== undefined) {
        const cleanPayload = validatePayload(data.payload, row.schemaSnapshot)
        add('payload', JSON.stringify(cleanPayload), '::jsonb')
      }
      if (generalNotes !== undefined) add('general_notes', generalNotes)

      if (row.ownerUserId === null) {
        // Atomic conditional claim on first actual edit save: WHERE owner_user_id IS NULL
        sets.push('owner_user_id=internal.actor()')
        add('owner_name', row.actorName)
        sets.push('claimed_at=clock_timestamp()')
        const claimed = await db.query(
          `UPDATE app.engineering_form_submissions
           SET ${sets.join(', ')}
           WHERE project_id=$1 AND id=$2 AND archived_at IS NULL AND is_locked = false AND owner_user_id IS NULL`,
          params,
        )
        if (claimed.rowCount !== 1) {
          const latest = await db.query<{ ownerName: string; isLocked: boolean }>(
            'SELECT owner_name AS "ownerName", is_locked AS "isLocked" FROM app.engineering_form_submissions WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',
            [pid, sid],
          )
          if (!latest.rows[0]) throw new NotFoundError('Form submission not found')
          if (latest.rows[0].isLocked) {
            throw new FormConflictError(
              'FORM_LOCKED',
              'هذه الاستمارة معتمدة ومقفولة ولا يمكن تعديلها إلا بعد فك القفل من مدير القسم.',
            )
          }
          const who = latest.rows[0].ownerName || 'مشرف آخر'
          throw new FormConflictError(
            'FORM_OWNED_BY_OTHER',
            `تعذّر الحفظ لأن الاستمارة استُلمت قبل لحظات بواسطة ${who}.`,
          )
        }
      } else {
        const updated = await db.query(
          `UPDATE app.engineering_form_submissions
           SET ${sets.join(', ')}
           WHERE project_id=$1 AND id=$2 AND archived_at IS NULL AND is_locked = false`,
          params,
        )
        if (updated.rowCount !== 1) throw new NotFoundError('Form submission not found')
      }

      return (await selectSingleSubmission(db, pid, sid))!
    })
  }

  async unlockSubmission(
    session: TrustedSession,
    projectId: string,
    submissionId: string,
  ): Promise<FormSubmissionRecord> {
    const pid = uuid(projectId, 'projectId')
    const sid = uuid(submissionId, 'submissionId')
    return withActor(this.pool, session, async (db) => {
      try {
        const res = await db.query<{ ok: boolean }>(
          'SELECT app.unlock_form_submission($1, $2) AS ok',
          [pid, sid],
        )
        if (!res.rows[0]?.ok) throw new NotFoundError('Form submission not found')
      } catch (err) {
        const msg = err && typeof err === 'object' && 'message' in err ? String(err.message) : ''
        if (msg.includes('DEPT_MANAGER_REQUIRED')) {
          throw new ForbiddenError('فك قفل الاستمارة مخصص لمدير القسم أو مدير النظام فقط.')
        }
        throw err
      }
      return (await selectSingleSubmission(db, pid, sid))!
    })
  }

  async releaseSubmissionOwnership(
    session: TrustedSession,
    projectId: string,
    submissionId: string,
  ): Promise<FormSubmissionRecord> {
    const pid = uuid(projectId, 'projectId')
    const sid = uuid(submissionId, 'submissionId')
    return withActor(this.pool, session, async (db) => {
      try {
        const res = await db.query<{ ok: boolean }>(
          'SELECT app.release_form_submission($1, $2) AS ok',
          [pid, sid],
        )
        if (!res.rows[0]?.ok) throw new NotFoundError('Form submission not found')
      } catch (err) {
        const msg = err && typeof err === 'object' && 'message' in err ? String(err.message) : ''
        if (msg.includes('FORM_LOCKED')) {
          throw new FormConflictError('FORM_LOCKED', 'لا يمكن إتاحة استمارة معتمدة ومقفولة إلا بعد فك القفل من مدير القسم.')
        }
        if (msg.includes('FORM_OWNED_BY_OTHER')) {
          throw new ForbiddenError('إتاحة الاستمارة متاحة لصاحبها فقط أو لمدير القسم / مدير النظام.')
        }
        throw err
      }
      return (await selectSingleSubmission(db, pid, sid))!
    })
  }

  async transferSubmissionOwnership(
    session: TrustedSession,
    projectId: string,
    submissionId: string,
    input: unknown,
  ): Promise<FormSubmissionRecord> {
    const pid = uuid(projectId, 'projectId')
    const sid = uuid(submissionId, 'submissionId')
    const obj = inputObject(input, ['newOwnerId'])
    const newOwnerId = uuid(obj.newOwnerId, 'newOwnerId')
    return withActor(this.pool, session, async (db) => {
      try {
        const res = await db.query<{ ok: boolean }>(
          'SELECT app.transfer_form_submission($1, $2, $3) AS ok',
          [pid, sid, newOwnerId],
        )
        if (!res.rows[0]?.ok) throw new NotFoundError('Form submission not found')
      } catch (err) {
        const msg = err && typeof err === 'object' && 'message' in err ? String(err.message) : ''
        if (msg.includes('DEPT_MANAGER_REQUIRED')) {
          throw new ForbiddenError('تحويل ملكية الاستمارة مخصص لمدير القسم أو مدير النظام فقط.')
        }
        throw err
      }
      return (await selectSingleSubmission(db, pid, sid))!
    })
  }

  async setSubmissionRafidTransferred(
    session: TrustedSession,
    projectId: string,
    submissionId: string,
    input: unknown,
  ): Promise<FormSubmissionRecord> {
    const pid = uuid(projectId, 'projectId')
    const sid = uuid(submissionId, 'submissionId')
    const obj = inputObject(input, ['transferred'])
    if (typeof obj.transferred !== 'boolean') {
      throw new ValidationError('transferred: expected boolean')
    }
    return withActor(this.pool, session, async (db) => {
      try {
        await db.query('SELECT app.set_form_rafid_transferred($1, $2, $3)', [pid, sid, obj.transferred])
      } catch (err) {
        const msg = err && typeof err === 'object' && 'message' in err ? String(err.message) : ''
        if (msg.includes('ENTITY_NOT_FOUND')) throw new NotFoundError('Form submission not found')
        if (msg.includes('FORM_NOT_APPROVED')) {
          throw new ValidationError('لا يمكن تأشير النقل إلى رافد إلا للاستمارات المعتمدة فقط.')
        }
        throw err
      }
      return (await selectSingleSubmission(db, pid, sid))!
    })
  }

  async saveProjectV17Structure(
    session: TrustedSession,
    projectId: string,
    templateId: string,
    input: unknown,
  ): Promise<{ v17Customization: V17FormCustomization | null }> {
    const pid = uuid(projectId, 'projectId')
    const tid = uuid(templateId, 'templateId')
    const data = inputObject(input, ['customization'])
    const clean =
      data.customization === null || data.customization === undefined
        ? null
        : (validateV17Customization(data.customization) ?? null)

    return withActor(this.pool, session, async (db) => {
      const check = await db.query<{ exists: boolean; allowed: boolean }>(
        `SELECT EXISTS(SELECT 1 FROM app.projects WHERE id=$1) AS exists,
                (internal.active_user()
                 AND internal.account_type() = 'internal'
                 AND internal.has_module_access('projects', 'supervisor')
                 AND (internal.is_projects_dept_manager() OR internal.manages($1) OR internal.member_of($1))) AS allowed`,
        [pid],
      )
      if (!check.rows[0]?.exists) throw new NotFoundError('Project not found')
      requirePermission(check.rows[0]?.allowed === true)

      const tmpl = await db.query<{ id: string }>(
        'SELECT id FROM app.engineering_form_templates WHERE id=$1 AND archived_at IS NULL AND (project_id IS NULL OR project_id=$2)',
        [tid, pid],
      )
      if (!tmpl.rows[0]) throw new NotFoundError('Form template not found')

      await db.query(
        `INSERT INTO app.project_form_customizations(project_id, template_id, v17_customization, updated_by)
         VALUES($1, $2, $3::jsonb, internal.actor())
         ON CONFLICT (project_id, template_id) DO UPDATE SET
           v17_customization = EXCLUDED.v17_customization,
           updated_by = internal.actor()`,
        [pid, tid, clean ? JSON.stringify(clean) : null],
      )

      return { v17Customization: clean }
    })
  }

  async listStructurePropagationTargets(
    session: TrustedSession,
    sourceProjectId: string,
    templateId: string,
  ): Promise<StructurePropagationTarget[]> {
    const sourcePid = uuid(sourceProjectId, 'projectId')
    const tid = uuid(templateId, 'templateId')

    return withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, sourcePid)
      const tmpl = await db.query<{ id: string }>(
        'SELECT id FROM app.engineering_form_templates WHERE id=$1 AND archived_at IS NULL',
        [tid],
      )
      if (!tmpl.rows[0]) throw new NotFoundError('Form template not found')

      const rows = await db.query<{
        projectId: string
        projectName: string
        mosqueName: string
        area: string
        hasLocked: boolean
        hasDraft: boolean
        hasExistingCustomization: boolean
      }>(
        `SELECT p.id AS "projectId",
                p.name AS "projectName",
                COALESCE(
                  (SELECT mf.name FROM app.project_mosque_links pml
                   JOIN app.mosque_files mf ON mf.id = pml.mosque_file_id
                   JOIN app.workspaces w ON w.id = mf.workspace_id
                   WHERE pml.project_id = p.id
                   ORDER BY (w.owner_id = internal.actor()) DESC, mf.created_at ASC
                   LIMIT 1),
                  p.name
                ) AS "mosqueName",
                COALESCE(
                  (SELECT mf.area FROM app.project_mosque_links pml
                   JOIN app.mosque_files mf ON mf.id = pml.mosque_file_id
                   JOIN app.workspaces w ON w.id = mf.workspace_id
                   WHERE pml.project_id = p.id
                   ORDER BY (w.owner_id = internal.actor()) DESC, mf.created_at ASC
                   LIMIT 1),
                  ''
                ) AS "area",
                EXISTS(
                  SELECT 1 FROM app.engineering_form_submissions s
                  WHERE s.project_id = p.id AND s.template_id = $2
                    AND s.archived_at IS NULL
                    AND (s.is_locked = true OR s.status = 'completed')
                ) AS "hasLocked",
                EXISTS(
                  SELECT 1 FROM app.engineering_form_submissions s
                  WHERE s.project_id = p.id AND s.template_id = $2
                    AND s.archived_at IS NULL
                    AND s.is_locked = false AND s.status = 'draft'
                ) AS "hasDraft",
                EXISTS(
                  SELECT 1 FROM app.project_form_customizations c
                  WHERE c.project_id = p.id AND c.template_id = $2
                    AND c.v17_customization IS NOT NULL
                ) AS "hasExistingCustomization"
         FROM app.projects p
         WHERE p.archived_at IS NULL
           AND p.id <> $1
           AND internal.active_user()
           AND internal.account_type() = 'internal'
           AND internal.has_module_access('projects', 'supervisor')
           AND (internal.is_projects_dept_manager() OR internal.manages(p.id) OR internal.member_of(p.id))
         ORDER BY p.updated_at DESC, p.name ASC`,
        [sourcePid, tid],
      )

      return rows.rows.map((r) => {
        const status: StructurePropagationTarget['status'] = r.hasLocked
          ? 'locked'
          : r.hasDraft
            ? 'draft'
            : 'not_started'
        return {
          projectId: r.projectId,
          projectName: r.projectName,
          mosqueName: r.mosqueName || r.projectName,
          area: r.area || '',
          status,
          canApply: !r.hasLocked,
          ...(r.hasLocked ? { reason: 'معتمدة ومقفولة — محمية تلقائيًا من التعميم' } : {}),
          hasExistingCustomization: r.hasExistingCustomization,
        }
      })
    })
  }

  async propagateV17Structure(
    session: TrustedSession,
    sourceProjectId: string,
    templateId: string,
    input: unknown,
  ): Promise<StructurePropagationResult> {
    const sourcePid = uuid(sourceProjectId, 'projectId')
    const tid = uuid(templateId, 'templateId')
    const data = inputObject(input, ['targetProjectIds', 'customization'])

    if (!Array.isArray(data.targetProjectIds) || data.targetProjectIds.length === 0) {
      throw new ValidationError('targetProjectIds: اختر مسجدًا واحدًا على الأقل للتعميم.')
    }
    const cleanTargetIds = Array.from(
      new Set(
        data.targetProjectIds
          .slice(0, 100)
          .map((id, idx) => uuid(id, `targetProjectIds[${idx}]`))
          .filter((id) => id !== sourcePid),
      ),
    )
    if (cleanTargetIds.length === 0) {
      throw new ValidationError('targetProjectIds: اختر مسجدًا آخر للتعميم.')
    }

    const cleanCust =
      data.customization === null || data.customization === undefined
        ? null
        : (validateV17Customization(data.customization) ?? null)

    return withActor(this.pool, session, async (db) => {
      await assertCanReadProject(db, sourcePid)
      const tmpl = await db.query<{ id: string }>(
        'SELECT id FROM app.engineering_form_templates WHERE id=$1 AND archived_at IS NULL',
        [tid],
      )
      if (!tmpl.rows[0]) throw new NotFoundError('Form template not found')

      const appliedProjectIds: string[] = []
      const skippedLocked: StructurePropagationResult['skippedLocked'] = []

      for (const targetPid of cleanTargetIds) {
        const proj = await db.query<{ id: string; name: string; allowed: boolean }>(
          `SELECT id, name,
                  (internal.active_user()
                   AND internal.account_type() = 'internal'
                   AND internal.has_module_access('projects', 'supervisor')
                   AND (internal.is_projects_dept_manager() OR internal.manages(id) OR internal.member_of(id))) AS allowed
           FROM app.projects
           WHERE id=$1 AND archived_at IS NULL`,
          [targetPid],
        )
        const pRow = proj.rows[0]
        if (!pRow || !pRow.allowed) continue

        // Strict automatic guard: never propagate onto locked/approved forms
        const lockedCheck = await db.query<{ isLocked: boolean }>(
          `SELECT EXISTS(
             SELECT 1 FROM app.engineering_form_submissions
             WHERE project_id=$1 AND template_id=$2 AND archived_at IS NULL
               AND (is_locked = true OR status = 'completed')
           ) AS "isLocked"`,
          [targetPid, tid],
        )
        if (lockedCheck.rows[0]?.isLocked) {
          skippedLocked.push({
            projectId: targetPid,
            projectName: pRow.name,
            reason: 'الاستمارة معتمدة ومقفولة — محمية تلقائيًا من التعميم',
          })
          continue
        }

        await db.query(
          `INSERT INTO app.project_form_customizations(project_id, template_id, v17_customization, updated_by)
           VALUES($1, $2, $3::jsonb, internal.actor())
           ON CONFLICT (project_id, template_id) DO UPDATE SET
             v17_customization = EXCLUDED.v17_customization,
             updated_by = internal.actor()`,
          [targetPid, tid, cleanCust ? JSON.stringify(cleanCust) : null],
        )

        // Mirror structure onto any existing unlocked draft submission(s) in that project
        // while keeping all batch checks, notes, and photos untouched.
        const draftSubs = await db.query<{ id: string; payload: FormSubmissionPayload }>(
          `SELECT id, payload
           FROM app.engineering_form_submissions
           WHERE project_id=$1 AND template_id=$2 AND archived_at IS NULL
             AND is_locked = false AND status = 'draft'
             AND internal.edits_form_submission(id)`,
          [targetPid, tid],
        )
        for (const sub of draftSubs.rows) {
          const prevPayload = sub.payload ?? { contexts: {} }
          const prevV17: V17FormPayload = prevPayload.v17
            ? { ...prevPayload.v17 }
            : { schemaVersion: 17 }
          if (cleanCust) {
            prevV17.customization = cleanCust
          } else {
            delete prevV17.customization
          }
          const nextPayload: FormSubmissionPayload = {
            contexts: prevPayload.contexts ?? {},
            v17: prevV17,
          }
          await db.query(
            `UPDATE app.engineering_form_submissions
             SET payload = $3::jsonb
             WHERE project_id=$1 AND id=$2 AND archived_at IS NULL AND is_locked = false`,
            [targetPid, sub.id, JSON.stringify(nextPayload)],
          )
        }

        appliedProjectIds.push(targetPid)
      }

      return {
        appliedProjectIds,
        appliedCount: appliedProjectIds.length,
        skippedLocked,
      }
    })
  }

  async archiveSubmission(session: TrustedSession, projectId: string, submissionId: string): Promise<void> {
    const pid = uuid(projectId, 'projectId')
    const sid = uuid(submissionId, 'submissionId')
    await withActor(this.pool, session, async (db) => {
      const check = await db.query<{ allowed: boolean; isLocked: boolean }>(
        'SELECT internal.edits_form_submission(id) AS allowed, is_locked AS "isLocked" FROM app.engineering_form_submissions WHERE project_id=$1 AND id=$2 AND archived_at IS NULL',
        [pid, sid],
      )
      if (!check.rows[0]) throw new NotFoundError('Form submission not found')
      if (check.rows[0].isLocked) {
        throw new FormConflictError('FORM_LOCKED', 'لا يمكن حذف استمارة معتمدة ومقفولة إلا بعد فك القفل من مدير القسم.')
      }
      requirePermission(check.rows[0].allowed === true)
      const res = await db.query(
        'UPDATE app.engineering_form_submissions SET archived_at=clock_timestamp() WHERE project_id=$1 AND id=$2 AND archived_at IS NULL AND is_locked = false',
        [pid, sid],
      )
      if (res.rowCount !== 1) throw new NotFoundError('Form submission not found')
    })
  }
}
