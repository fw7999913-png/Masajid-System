import { describe, expect, it } from 'vitest'
import { addDecimal, formatDecimalDisplay, multiplyDecimal, parseDecimal, toCanonicalDecimal } from './decimal'
import { calculateMeasurement, computeCostComparison } from './calculations'

describe('exact fixed-scale decimal arithmetic', () => {
  it('avoids floating-point drift on 0.1 + 0.2 and decimal multiplication', () => {
    const a = parseDecimal('0.1')
    const b = parseDecimal('0.2')
    expect(a.ok && b.ok).toBe(true)
    if (a.ok && b.ok && a.value !== null && b.value !== null) {
      expect(toCanonicalDecimal(addDecimal(a.value, b.value))).toBe('0.3')
      expect(toCanonicalDecimal(multiplyDecimal(a.value, b.value))).toBe('0.02')
    }
  })

  it('preserves blank/null as unknown (null) instead of converting to zero', () => {
    expect(parseDecimal('')).toEqual({ ok: true, value: null })
    expect(parseDecimal('   ')).toEqual({ ok: true, value: null })
    expect(parseDecimal(null)).toEqual({ ok: true, value: null })
    expect(formatDecimalDisplay(null)).toBe('لم يُحدد')
  })

  it('rejects NaN, Infinity, negative numbers by default, and invalid strings', () => {
    expect(parseDecimal(Number.NaN).ok).toBe(false)
    expect(parseDecimal(Number.POSITIVE_INFINITY).ok).toBe(false)
    expect(parseDecimal('-5').ok).toBe(false)
    expect(parseDecimal('abc').ok).toBe(false)
    expect(parseDecimal('٠.٥')).toEqual({ ok: true, value: 500_000n })
  })
})

describe('engineering measurement calculations', () => {
  it('calculates wall/paint area with multiple door/window deductions and optional unit price', () => {
    const result = calculateMeasurement({
      method: 'area',
      length: '12.5',
      width: '3.2',
      count: '2',
      openings: [
        { label: 'باب', width: '1.2', height: '2.2', count: '1' },
        { label: 'نافذة', width: '1.5', height: '1.2', count: '2' },
      ],
      unitPrice: '35.5',
    })
    expect(result.ok).toBe(true)
    if (result.ok) {
      // Gross: 12.5 * 3.2 * 2 = 80 m2
      // Openings: (1.2 * 2.2 * 1) + (1.5 * 1.2 * 2) = 2.64 + 3.6 = 6.24 m2
      // Net: 80 - 6.24 = 73.76 m2
      // Estimated: 73.76 * 35.5 = 2618.48
      expect(result.unit).toBe('m2')
      expect(result.canonical.deduction).toBe('6.24')
      expect(result.canonical.netQuantity).toBe('73.76')
      expect(result.canonical.estimatedTotal).toBe('2618.48')
    }
  })

  it('rejects openings deduction exceeding gross area', () => {
    const result = calculateMeasurement({
      method: 'area',
      length: '2',
      width: '2',
      openings: [{ width: '3', height: '2', count: '1' }],
    })
    expect(result.ok).toBe(false)
  })

  it('calculates volume, linear length, and direct count while keeping missing unit price as null', () => {
    const vol = calculateMeasurement({ method: 'volume', length: '4', width: '2.5', height: '0.2', count: '3' })
    expect(vol.ok).toBe(true)
    if (vol.ok) {
      expect(vol.unit).toBe('m3')
      expect(vol.canonical.netQuantity).toBe('6')
      expect(vol.estimatedTotal).toBeNull()
    }

    const len = calculateMeasurement({ method: 'length', length: '15.25', count: '4' })
    expect(len.ok).toBe(true)
    if (len.ok) {
      expect(len.unit).toBe('m')
      expect(len.canonical.netQuantity).toBe('61')
    }

    const cnt = calculateMeasurement({ method: 'count', count: '18', unitPrice: '45' })
    expect(cnt.ok).toBe(true)
    if (cnt.ok) {
      expect(cnt.unit).toBe('item')
      expect(cnt.canonical.netQuantity).toBe('18')
      expect(cnt.canonical.estimatedTotal).toBe('810')
    }
  })
})

describe('estimated vs actual cost comparison', () => {
  it('detects saving, overrun, and on-budget accurately using decimal math', () => {
    const saving = computeCostComparison({
      currency: 'SAR',
      estimated: { itemCount: 2, unknownCount: 0, knownSubtotal: '1000.50', total: '1000.50' },
      actual: { itemCount: 2, unknownCount: 0, knownSubtotal: '950.20', total: '950.20' },
    })
    expect(saving.status).toBe('saving')
    expect(saving.varianceFormatted).toBe('50.3')

    const overrun = computeCostComparison({
      currency: 'SAR',
      estimated: { itemCount: 1, unknownCount: 0, knownSubtotal: '500', total: '500' },
      actual: { itemCount: 1, unknownCount: 0, knownSubtotal: '625.75', total: '625.75' },
    })
    expect(overrun.status).toBe('overrun')
    expect(overrun.varianceFormatted).toBe('125.75')

    const exact = computeCostComparison({
      currency: 'SAR',
      estimated: { itemCount: 1, unknownCount: 0, knownSubtotal: '300', total: '300' },
      actual: { itemCount: 1, unknownCount: 0, knownSubtotal: '300', total: '300' },
    })
    expect(exact.status).toBe('on_budget')
    expect(exact.varianceFormatted).toBe('0')
  })

  it('marks comparison incomplete instead of treating unknown cost items as zero', () => {
    const incomplete = computeCostComparison({
      currency: 'SAR',
      estimated: { itemCount: 2, unknownCount: 1, knownSubtotal: '400', total: null },
      actual: { itemCount: 1, unknownCount: 0, knownSubtotal: '350', total: '350' },
    })
    expect(incomplete.status).toBe('incomplete')
    expect(incomplete.hasUnknowns).toBe(true)
    expect(incomplete.totalUnknownCount).toBe(1)
    expect(incomplete.varianceFormatted).toBeNull()
  })
})
