// Exact fixed-scale decimal arithmetic using BigInt (6 fractional digits, matching PostgreSQL numeric(18,6)).
// Avoids IEEE-754 floating-point drift such as 0.1 + 0.2 = 0.30000000000000004.

export const DECIMAL_SCALE = 1_000_000n
const SCALE_DIGITS = 6
const ARABIC_INDIC_MAP: Record<string, string> = {
  '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
  '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  '٫': '.', '،': '.',
}

export function normalizeNumericInput(raw: string): string {
  return raw
    .trim()
    .replace(/[٠-٩٫،]/g, (ch) => ARABIC_INDIC_MAP[ch] ?? ch)
    .replace(/\s+/g, '')
}

export type ParsedDecimal =
  | { ok: true; value: bigint | null }
  | { ok: false; error: string }

export function parseDecimal(
  input: string | number | null | undefined,
  options: { allowNegative?: boolean } = {},
): ParsedDecimal {
  if (input === null || input === undefined) return { ok: true, value: null }
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return { ok: false, error: 'القيمة الرقمية غير صالحة.' }
    return parseDecimal(String(input), options)
  }
  const normalized = normalizeNumericInput(input)
  if (!normalized) return { ok: true, value: null }

  const match = normalized.match(/^([+-])?(\d+)(?:\.(\d+))?$/)
  if (!match) return { ok: false, error: 'أدخل رقمًا عشريًا صالحًا.' }

  const sign = match[1] === '-' ? -1n : 1n
  if (sign < 0n && !options.allowNegative) {
    return { ok: false, error: 'لا يُسمح بالقيم السالبة.' }
  }

  const wholePart = match[2]!
  const fracPart = match[3] ?? ''
  if (wholePart.length > 12) return { ok: false, error: 'الرقم أكبر من الحد المسموح.' }
  if (fracPart.length > SCALE_DIGITS) {
    return { ok: false, error: 'الحد الأقصى للخانات العشرية هو 6 خانات.' }
  }

  const paddedFrac = fracPart.padEnd(SCALE_DIGITS, '0')
  const scaled = (BigInt(wholePart) * DECIMAL_SCALE + BigInt(paddedFrac)) * sign
  return { ok: true, value: scaled }
}

export function addDecimal(a: bigint, b: bigint): bigint {
  return a + b
}

export function subtractDecimal(a: bigint, b: bigint): bigint {
  return a - b
}

export function multiplyDecimal(a: bigint, b: bigint): bigint {
  const product = a * b
  const half = DECIMAL_SCALE / 2n
  return product >= 0n
    ? (product + half) / DECIMAL_SCALE
    : (product - half) / DECIMAL_SCALE
}

export function toCanonicalDecimal(value: bigint | null): string | null {
  if (value === null) return null
  const negative = value < 0n
  const abs = negative ? -value : value
  const whole = abs / DECIMAL_SCALE
  const frac = (abs % DECIMAL_SCALE).toString().padStart(SCALE_DIGITS, '0').replace(/0+$/, '')
  const body = frac ? `${whole.toString()}.${frac}` : whole.toString()
  return negative && abs > 0n ? `-${body}` : body
}

export function formatDecimalDisplay(
  value: bigint | string | null | undefined,
  maxDecimals = 2,
): string {
  if (value === null || value === undefined) return 'لم يُحدد'
  let scaled: bigint
  if (typeof value === 'bigint') {
    scaled = value
  } else {
    const parsed = parseDecimal(value, { allowNegative: true })
    if (!parsed.ok || parsed.value === null) return 'لم يُحدد'
    scaled = parsed.value
  }

  const negative = scaled < 0n
  const abs = negative ? -scaled : scaled
  const factor = 10n ** BigInt(Math.max(0, SCALE_DIGITS - maxDecimals))
  const rounded = factor > 1n ? ((abs + factor / 2n) / factor) * factor : abs

  const whole = rounded / DECIMAL_SCALE
  const rawFrac = (rounded % DECIMAL_SCALE).toString().padStart(SCALE_DIGITS, '0').slice(0, maxDecimals)
  const trimmedFrac = rawFrac.replace(/0+$/, '')
  const groupedWhole = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  const body = trimmedFrac ? `${groupedWhole}.${trimmedFrac}` : groupedWhole
  return negative && rounded > 0n ? `-${body}` : body
}
