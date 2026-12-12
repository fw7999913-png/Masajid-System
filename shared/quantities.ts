// Wire contracts for Phase 5 measurements, quantity items, calculator saves, and costs.
export type MeasurementMethod = 'length' | 'area' | 'volume' | 'count'
export type MeasurementUnit = 'm' | 'm2' | 'm3' | 'item'
export type CostKind = 'estimated' | 'actual'
export type CostVerificationStatus = 'pending' | 'verified' | 'approved'

export interface MeasurementRecord {
  id: string
  projectId: string
  observationId: string | null
  observationDescription: string | null
  method: MeasurementMethod
  unit: MeasurementUnit
  label: string | null
  length: string | null
  width: string | null
  height: string | null
  itemCount: string | null
  deduction: string
  computedQuantity: string | null
  notes: string
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
  canEdit: boolean
}

export interface QuantityItemRecord {
  id: string
  projectId: string
  itemKey: string
  description: string
  unit: MeasurementUnit
  quantity: string | null
  measurementId: string | null
  measurementLabel: string | null
  measurementMethod: MeasurementMethod | null
  resolvedQuantity: string | null
  linkedObservationIds: string[]
  linkedObservationDescriptions: string[]
  notes: string
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
  canEdit: boolean
}

export interface CostItemRecord {
  id: string
  projectId: string
  quantityId: string
  quantityItemKey: string
  quantityDescription: string
  quantityUnit: MeasurementUnit
  resolvedQuantity: string | null
  kind: CostKind
  currency: string
  unitPrice: string | null
  directAmount: string | null
  amount: string | null
  verificationStatus: CostVerificationStatus
  notes: string
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
  canEdit: boolean
}

export interface CurrencyCostKindSummary {
  itemCount: number
  unknownCount: number
  knownSubtotal: string | null
  total: string | null
}

export interface CurrencyCostSummary {
  currency: string
  estimated: CurrencyCostKindSummary
  actual: CurrencyCostKindSummary
}

export interface ProjectCostsResponse {
  items: CostItemRecord[]
  totals: CurrencyCostSummary[]
}
