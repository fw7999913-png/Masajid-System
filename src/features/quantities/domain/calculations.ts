import type {
  CostKind,
  CostVerificationStatus,
  CurrencyCostSummary,
  MeasurementMethod,
  MeasurementUnit,
} from '../../../../shared/quantities'
import {
  addDecimal,
  DECIMAL_SCALE,
  formatDecimalDisplay,
  multiplyDecimal,
  parseDecimal,
  subtractDecimal,
  toCanonicalDecimal,
} from './decimal'

export const measurementMethodLabels: Record<MeasurementMethod, string> = {
  area: 'مساحة (م²)',
  volume: 'حجم (م³)',
  length: 'طول خطي (م)',
  count: 'عدد مباشر',
}

export const measurementUnitLabels: Record<MeasurementUnit, string> = {
  m: 'متر طولي (م)',
  m2: 'متر مربع (م²)',
  m3: 'متر مكعب (م³)',
  item: 'وحدة / عدد',
}

export const measurementUnitShort: Record<MeasurementUnit, string> = {
  m: 'م',
  m2: 'م²',
  m3: 'م³',
  item: 'وحدة',
}

export const unitByMethod: Record<MeasurementMethod, MeasurementUnit> = {
  length: 'm',
  area: 'm2',
  volume: 'm3',
  count: 'item',
}

export const costKindLabels: Record<CostKind, string> = {
  estimated: 'تقديرية',
  actual: 'فعلية',
}

export const costVerificationLabels: Record<CostVerificationStatus, string> = {
  pending: 'قيد المراجعة',
  verified: 'تم التحقق',
  approved: 'معتمد',
}

export const currencyLabels: Record<string, string> = {
  SAR: 'ريال سعودي (SAR)',
  USD: 'دولار أمريكي (USD)',
}

export interface OpeningDimensionInput {
  label?: string
  width: string
  height: string
  count?: string
}

export interface CalculatorInput {
  method: MeasurementMethod
  length?: string
  width?: string
  height?: string
  count?: string
  openings?: readonly OpeningDimensionInput[]
  deductionArea?: string
  unitPrice?: string
}

export type CalculatorResult =
  | {
      ok: true
      unit: MeasurementUnit
      grossQuantity: bigint
      deduction: bigint
      netQuantity: bigint
      estimatedTotal: bigint | null
      canonical: {
        length: string | null
        width: string | null
        height: string | null
        itemCount: string | null
        deduction: string
        netQuantity: string
        unitPrice: string | null
        estimatedTotal: string | null
      }
    }
  | { ok: false; error: string }

export function calculateMeasurement(input: CalculatorInput): CalculatorResult {
  const unit = unitByMethod[input.method]
  const parsedLength = parseDecimal(input.length)
  if (!parsedLength.ok) return { ok: false, error: `الطول: ${parsedLength.error}` }
  const parsedWidth = parseDecimal(input.width)
  if (!parsedWidth.ok) return { ok: false, error: `العرض/الارتفاع: ${parsedWidth.error}` }
  const parsedHeight = parseDecimal(input.height)
  if (!parsedHeight.ok) return { ok: false, error: `الارتفاع/العمق: ${parsedHeight.error}` }
  const parsedCount = parseDecimal(input.count)
  if (!parsedCount.ok) return { ok: false, error: `العدد: ${parsedCount.error}` }
  const parsedUnitPrice = parseDecimal(input.unitPrice)
  if (!parsedUnitPrice.ok) return { ok: false, error: `سعر الوحدة: ${parsedUnitPrice.error}` }

  let grossQuantity: bigint
  let deduction = 0n
  let lengthVal: bigint | null = null
  let widthVal: bigint | null = null
  let heightVal: bigint | null = null
  let countVal: bigint | null

  if (input.method === 'length') {
    if (parsedLength.value === null) return { ok: false, error: 'أدخل الطول لحساب الطول الخطي.' }
    lengthVal = parsedLength.value
    const multiplier = parsedCount.value ?? DECIMAL_SCALE
    countVal = parsedCount.value
    grossQuantity = multiplyDecimal(lengthVal, multiplier)
  } else if (input.method === 'area') {
    if (parsedLength.value === null || parsedWidth.value === null) {
      return { ok: false, error: 'أدخل الطول والعرض (أو الارتفاع) لحساب المساحة.' }
    }
    lengthVal = parsedLength.value
    widthVal = parsedWidth.value
    const multiplier = parsedCount.value ?? DECIMAL_SCALE
    countVal = parsedCount.value
    grossQuantity = multiplyDecimal(multiplyDecimal(lengthVal, widthVal), multiplier)

    const parsedDirectDeduction = parseDecimal(input.deductionArea)
    if (!parsedDirectDeduction.ok) return { ok: false, error: `طرح الفتحات: ${parsedDirectDeduction.error}` }
    if (parsedDirectDeduction.value !== null) {
      deduction = addDecimal(deduction, parsedDirectDeduction.value)
    }

    if (input.openings) {
      for (const opening of input.openings) {
        const w = parseDecimal(opening.width)
        const h = parseDecimal(opening.height)
        const c = parseDecimal(opening.count)
        if (!w.ok || !h.ok || !c.ok) {
          return { ok: false, error: 'تحقق من أبعاد فتحات الأبواب والنوافذ المدخلة.' }
        }
        if (w.value === null && h.value === null) continue
        if (w.value === null || h.value === null) {
          return { ok: false, error: 'أدخل عرض وارتفاع كل فتحة ترغب بطرحها.' }
        }
        const openingCount = c.value ?? DECIMAL_SCALE
        const openingArea = multiplyDecimal(multiplyDecimal(w.value, h.value), openingCount)
        deduction = addDecimal(deduction, openingArea)
      }
    }

    if (deduction > grossQuantity) {
      return { ok: false, error: 'مساحة الفتحات المطروحة أكبر من المساحة الإجمالية.' }
    }
  } else if (input.method === 'volume') {
    if (parsedLength.value === null || parsedWidth.value === null || parsedHeight.value === null) {
      return { ok: false, error: 'أدخل الطول والعرض والارتفاع لحساب الحجم.' }
    }
    lengthVal = parsedLength.value
    widthVal = parsedWidth.value
    heightVal = parsedHeight.value
    const multiplier = parsedCount.value ?? DECIMAL_SCALE
    countVal = parsedCount.value
    grossQuantity = multiplyDecimal(multiplyDecimal(multiplyDecimal(lengthVal, widthVal), heightVal), multiplier)
  } else {
    if (parsedCount.value === null) return { ok: false, error: 'أدخل العدد لحساب الكمية.' }
    countVal = parsedCount.value
    grossQuantity = countVal
  }

  const netQuantity = subtractDecimal(grossQuantity, deduction)
  const estimatedTotal = parsedUnitPrice.value === null ? null : multiplyDecimal(netQuantity, parsedUnitPrice.value)

  return {
    ok: true,
    unit,
    grossQuantity,
    deduction,
    netQuantity,
    estimatedTotal,
    canonical: {
      length: toCanonicalDecimal(lengthVal),
      width: toCanonicalDecimal(widthVal),
      height: toCanonicalDecimal(heightVal),
      itemCount: toCanonicalDecimal(countVal),
      deduction: toCanonicalDecimal(deduction) ?? '0',
      netQuantity: toCanonicalDecimal(netQuantity) ?? '0',
      unitPrice: toCanonicalDecimal(parsedUnitPrice.value),
      estimatedTotal: toCanonicalDecimal(estimatedTotal),
    },
  }
}

export type CostVarianceStatus = 'saving' | 'overrun' | 'on_budget' | 'incomplete' | 'no_comparison'

export interface CostComparisonView {
  currency: string
  status: CostVarianceStatus
  statusLabel: string
  varianceFormatted: string | null
  hasUnknowns: boolean
  totalUnknownCount: number
}

export function computeCostComparison(summary: CurrencyCostSummary): CostComparisonView {
  const totalUnknownCount = summary.estimated.unknownCount + summary.actual.unknownCount
  const hasUnknowns = totalUnknownCount > 0

  if (summary.estimated.itemCount === 0 && summary.actual.itemCount === 0) {
    return {
      currency: summary.currency,
      status: 'no_comparison',
      statusLabel: 'لا توجد بنود تكلفة بعد',
      varianceFormatted: null,
      hasUnknowns: false,
      totalUnknownCount: 0,
    }
  }

  if (hasUnknowns) {
    return {
      currency: summary.currency,
      status: 'incomplete',
      statusLabel: 'مقارنة غير مكتملة (توجد بنود غير مسعّرة)',
      varianceFormatted: null,
      hasUnknowns: true,
      totalUnknownCount,
    }
  }

  if (summary.estimated.total === null || summary.actual.total === null) {
    return {
      currency: summary.currency,
      status: 'no_comparison',
      statusLabel: 'بانتظار تسجيل التقديري والفعلي للمقارنة',
      varianceFormatted: null,
      hasUnknowns: false,
      totalUnknownCount: 0,
    }
  }

  const est = parseDecimal(summary.estimated.total)
  const act = parseDecimal(summary.actual.total)
  if (!est.ok || !act.ok || est.value === null || act.value === null) {
    return {
      currency: summary.currency,
      status: 'incomplete',
      statusLabel: 'تعذّر احتساب الفرق',
      varianceFormatted: null,
      hasUnknowns: true,
      totalUnknownCount,
    }
  }

  const diff = subtractDecimal(act.value, est.value)
  if (diff < 0n) {
    return {
      currency: summary.currency,
      status: 'saving',
      statusLabel: 'وفر عن التقديري',
      varianceFormatted: formatDecimalDisplay(-diff, 2),
      hasUnknowns: false,
      totalUnknownCount: 0,
    }
  }
  if (diff > 0n) {
    return {
      currency: summary.currency,
      status: 'overrun',
      statusLabel: 'زيادة عن التقديري',
      varianceFormatted: formatDecimalDisplay(diff, 2),
      hasUnknowns: false,
      totalUnknownCount: 0,
    }
  }
  return {
    currency: summary.currency,
    status: 'on_budget',
    statusLabel: 'مطابق للتقديري',
    varianceFormatted: '0',
    hasUnknowns: false,
    totalUnknownCount: 0,
  }
}
