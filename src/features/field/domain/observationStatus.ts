import type { ObservationStatus } from '../../../../shared/field'

export const observationStatusLabels: Record<ObservationStatus, string> = {
  in_progress: 'قيد المتابعة',
  open: 'يحتاج معالجة',
  resolved: 'مكتمل (منجز)',
}

export function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0')
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-8${hex().slice(1)}-${hex()}${hex()}${hex()}`
}
