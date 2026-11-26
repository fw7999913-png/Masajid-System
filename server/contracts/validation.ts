export class ValidationError extends Error {}
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function uuid(value: unknown, field: string): string {
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw new ValidationError(`${field}: invalid UUID`)
  return value
}
export function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new ValidationError(`${field}: invalid text`)
  return value.trim()
}
export function inputObject(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ValidationError('Expected object')
  const result = value as Record<string, unknown>
  if (Object.keys(result).some((key) => !fields.includes(key))) throw new ValidationError('Unexpected field')
  return result
}
export function ids(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || !value.length || value.length > 100) throw new ValidationError(`${field}: expected IDs`)
  const list = value.map((v) => uuid(v, field))
  if (new Set(list).size !== list.length) throw new ValidationError(`${field}: duplicate IDs`)
  return list
}
