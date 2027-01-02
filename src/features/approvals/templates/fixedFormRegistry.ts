// Extensible Registry Architecture for Official Association Fixed Forms («النماذج الثابتة»).
// Intentionally empty in this phase (zero guessed templates): ready to register official association
// templates one by one with free in-app editing (texts, tables, numbers, dates, amounts), official
// PDF rendering, pre-mapped signature boxes, and direct submission into the Approvals engine.
import type { ApprovalRoutingMode, ApprovalTemplateSlot } from '../../../../shared/approvals'
import type { ModuleKey } from '../../../../shared/projects'

export type FixedFormFieldType =
  | 'text'
  | 'textarea'
  | 'number'
  | 'currency'
  | 'date'
  | 'select'
  | 'table'

export interface FixedFormTableColumn {
  key: string
  label: string
  type: 'text' | 'number' | 'currency' | 'date'
  widthPct?: number
}

export interface FixedFormFieldDefinition {
  key: string
  label: string
  type: FixedFormFieldType
  required?: boolean
  placeholder?: string
  defaultValue?: string | number
  options?: readonly string[]
  columns?: readonly FixedFormTableColumn[]
}

export interface FixedFormTemplateDefinition {
  /** Unique stable template identifier (e.g. 'payment-request-v1') */
  id: string
  /** Official form code used in PDF headers and DB sync */
  code: string
  moduleKey: ModuleKey
  title: string
  category: string
  description: string
  version: string
  defaultRoutingMode: ApprovalRoutingMode
  fields: readonly FixedFormFieldDefinition[]
  /** Pre-calibrated signature coordinates applied automatically when generating the PDF */
  signaturePresets: readonly ApprovalTemplateSlot[]
}

const registeredTemplates: FixedFormTemplateDefinition[] = []

export function registerFixedFormTemplate(template: FixedFormTemplateDefinition): void {
  const existingIdx = registeredTemplates.findIndex((t) => t.id === template.id || t.code === template.code)
  if (existingIdx >= 0) {
    registeredTemplates[existingIdx] = template
  } else {
    registeredTemplates.push(template)
  }
}

export function getRegisteredFixedForms(moduleKey?: ModuleKey): readonly FixedFormTemplateDefinition[] {
  if (!moduleKey) return [...registeredTemplates]
  return registeredTemplates.filter((t) => t.moduleKey === moduleKey)
}

export function getRegisteredFixedFormById(id: string): FixedFormTemplateDefinition | undefined {
  return registeredTemplates.find((t) => t.id === id || t.code === id)
}
