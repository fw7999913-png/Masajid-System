import { describe, expect, it } from 'vitest'
import { formatSaudiDateTime, fromRiyadhInputValue, toRiyadhInputValue } from './formatDateTime'

describe('Saudi Arabia (Asia/Riyadh) date/time formatting', () => {
  it('converts UTC timestamps across midnight into Asia/Riyadh (+03:00) input values', () => {
    expect(toRiyadhInputValue('2026-12-10T22:30:00Z')).toBe('2026-12-11T01:30')
    expect(fromRiyadhInputValue('2026-12-11T01:30')).toBe('2026-12-11T01:30:00+03:00')
    expect(new Date(fromRiyadhInputValue('2026-12-11T01:30')).toISOString()).toBe('2026-12-10T22:30:00.000Z')
  })

  it('formats display timestamps explicitly with Saudi timezone label', () => {
    const formatted = formatSaudiDateTime('2026-12-10T09:15:00Z')
    expect(formatted).toContain('بتوقيت السعودية')
    expect(formatted.length).toBeGreaterThan(15)
  })

  it('rejects malformed datetime-local values safely', () => {
    expect(fromRiyadhInputValue('not-a-date')).toBe('')
  })
})
