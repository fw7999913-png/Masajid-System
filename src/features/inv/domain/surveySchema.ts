/**
 * Shared Beneficiary Satisfaction Survey schema for Inventory Module (inv_).
 * Used identically by both Backend (`server/services/inv/`) and Frontend (`src/features/inv/`).
 *
 * Exact literal wording matched to the association's official survey template.
 * Each answered question is stored as a structured object with `count: 1`
 * so annual Excel aggregation (Batch 10) can sum exact counts cleanly.
 */

export type InvSurveyQuestionKey =
  | 'q1'
  | 'q2'
  | 'q3'
  | 'q4'
  | 'q5'
  | 'q6'
  | 'q7'
  | 'q8'
  | 'q9'

export type InvSurveyOptionKey =
  | 'strongly_agree'
  | 'agree'
  | 'unsure'
  | 'disagree'
  | 'strongly_disagree'

export type InvSurveySubmissionSource = 'staff_entry' | 'imam_direct' | 'imam_qr'

export interface InvSurveyOptionDef {
  readonly key: InvSurveyOptionKey
  readonly labelAr: string
  readonly score: number
  readonly isSatisfied: boolean
}

export interface InvSurveyQuestionDef {
  readonly key: InvSurveyQuestionKey
  readonly index: number
  readonly textAr: string
}

export interface InvSurveyAnswerEntry {
  optionKey: InvSurveyOptionKey
  optionLabel: string
  count: 1
}

export type InvSurveyAnswersMap = Record<InvSurveyQuestionKey, InvSurveyAnswerEntry>

export interface InvSurveyInputPayload {
  initiatives?: string[] | null
  /** Accepts either full `{ q1: { optionKey, optionLabel, count: 1 } }` or shorthand `{ q1: 'strongly_agree' }` */
  answers: Record<string, unknown>
  suggestions?: string | null
  adminMessage?: string | null
  newsChannel?: string | null
  respondentName?: string | null
  respondentPhone?: string | null
}

export interface InvNormalizedSurveyPayload {
  initiatives: string[]
  answers: InvSurveyAnswersMap
  suggestions: string | null
  adminMessage: string | null
  newsChannel: string | null
  respondentName: string | null
  respondentPhone: string | null
}

export interface InvSurveyDto {
  id: string
  operationId: string
  yearId: string
  submissionSource: InvSurveySubmissionSource
  initiatives: string[]
  answers: InvSurveyAnswersMap
  suggestions: string | null
  adminMessage: string | null
  newsChannel: string | null
  respondentName: string | null
  respondentPhone: string | null
  submittedBy: string | null
  submittedByName: string | null
  createdAt: string
}

export interface InvSurveyQuestionSummary {
  key: InvSurveyQuestionKey
  index: number
  textAr: string
  totalResponses: number
  counts: Record<InvSurveyOptionKey, number>
  satisfiedCount: number
  satisfactionPercent: number
  averageScore: number
}

export interface InvSurveySummaryResponse {
  yearNumber: number
  totalSurveys: number
  totalAnswers: number
  satisfiedAnswers: number
  overallSatisfactionPercent: number
  averageScore: number
  initiativesCounts: Record<string, number>
  newsChannelCounts: Record<string, number>
  bySource: Record<InvSurveySubmissionSource, number>
  questions: InvSurveyQuestionSummary[]
}

export interface InvConfirmReceiptValidationInput {
  opType: 'dispense' | 'supply'
  status: string
  hasSignedReceiptAttachment: boolean
  survey: InvSurveyInputPayload | null | undefined
}

export type InvConfirmReceiptValidationResult =
  | { ok: true; survey: InvNormalizedSurveyPayload }
  | { ok: false; message: string; missingField: 'operation_state' | 'signed_receipt' | 'survey' }

export const INV_SURVEY_INITIATIVES: readonly string[] = [
  'فرش',
  'صوتيات',
  'عناية',
  'شطاف حلزوني',
  'صيانة',
  'مصاحف',
  'جهاز تعطير',
] as const

export const INV_SURVEY_OPTIONS: readonly InvSurveyOptionDef[] = [
  { key: 'strongly_agree', labelAr: 'أوافق بشدة', score: 5, isSatisfied: true },
  { key: 'agree', labelAr: 'أوافق', score: 4, isSatisfied: true },
  { key: 'unsure', labelAr: 'غير متأكد', score: 3, isSatisfied: false },
  { key: 'disagree', labelAr: 'لا أوافق', score: 2, isSatisfied: false },
  { key: 'strongly_disagree', labelAr: 'لا أوافق بشدة', score: 1, isSatisfied: false },
] as const

export const INV_SURVEY_QUESTIONS: readonly InvSurveyQuestionDef[] = [
  { key: 'q1', index: 1, textAr: 'الخدمات التي تقدمها الجمعية ذات جودة عالية' },
  { key: 'q2', index: 2, textAr: 'الوصول للخدمات التي تقدمها الجمعية بسهولة ويسر' },
  { key: 'q3', index: 3, textAr: 'المدة الزمنية لتقديم خدمات الجمعية مناسبة' },
  { key: 'q4', index: 4, textAr: 'حسن تعاون منسوبي الجمعية' },
  { key: 'q5', index: 5, textAr: 'يتميز فريق عمل الجمعية بكفاءة أداء عالية' },
  { key: 'q6', index: 6, textAr: 'تحرص الجمعية على الاستجابة لطلبات المسجد' },
  { key: 'q7', index: 7, textAr: 'درجة المبادرة والتعاون لدى العاملين عالية' },
  { key: 'q8', index: 8, textAr: 'مبادرات ومشاريع الجمعية تتلمس احتياج المساجد' },
  { key: 'q9', index: 9, textAr: 'رضى جماعة المسجد على الخدمة المقدمة' },
] as const

export const INV_SURVEY_NEWS_CHANNELS: readonly string[] = [
  'واتساب',
  'إكس (تويتر)',
  'السناب شات',
  'الموقع الإلكتروني',
  'رسالة نصية',
  'توصية من إمام / زميل',
] as const

export const INV_SURVEY_QUESTION_COUNT = INV_SURVEY_QUESTIONS.length

export const INV_SURVEY_SOURCE_LABELS: Record<InvSurveySubmissionSource, string> = {
  staff_entry: 'إدخال الموظف (استلام ورقي)',
  imam_direct: 'توقيع مباشر من الإمام',
  imam_qr: 'رابط / رمز QR',
}

const OPTION_BY_KEY = new Map<string, InvSurveyOptionDef>(
  INV_SURVEY_OPTIONS.map((opt) => [opt.key, opt]),
)
const OPTION_BY_LABEL = new Map<string, InvSurveyOptionDef>(
  INV_SURVEY_OPTIONS.map((opt) => [opt.labelAr, opt]),
)
const INITIATIVE_SET = new Set<string>(INV_SURVEY_INITIATIVES)

function cleanOptionalText(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  return trimmed.slice(0, maxLen)
}

export function resolveSurveyOption(raw: unknown): InvSurveyOptionDef | null {
  if (typeof raw === 'string') {
    const clean = raw.trim()
    return OPTION_BY_KEY.get(clean) ?? OPTION_BY_LABEL.get(clean) ?? null
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>
    if (typeof obj.optionKey === 'string') {
      const byKey = OPTION_BY_KEY.get(obj.optionKey.trim())
      if (byKey) return byKey
    }
    if (typeof obj.optionLabel === 'string') {
      const byLabel = OPTION_BY_LABEL.get(obj.optionLabel.trim())
      if (byLabel) return byLabel
    }
  }
  return null
}

export function countAnsweredSurveyQuestions(
  answers: Partial<Record<InvSurveyQuestionKey, InvSurveyOptionKey | InvSurveyAnswerEntry | null | undefined>>,
): number {
  let answered = 0
  for (const q of INV_SURVEY_QUESTIONS) {
    if (resolveSurveyOption(answers[q.key]) !== null) {
      answered += 1
    }
  }
  return answered
}

export function validateAndNormalizeSurvey(
  raw: unknown,
): { ok: true; value: InvNormalizedSurveyPayload } | { ok: false; message: string; missingQuestions: InvSurveyQuestionKey[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      message: 'يرجى تعبئة الاستبيان الإلكتروني بالكامل (الأسئلة 1 إلى 9).',
      missingQuestions: INV_SURVEY_QUESTIONS.map((q) => q.key),
    }
  }

  const obj = raw as Record<string, unknown>
  const rawAnswers = obj.answers
  if (!rawAnswers || typeof rawAnswers !== 'object' || Array.isArray(rawAnswers)) {
    return {
      ok: false,
      message: 'يرجى الإجابة على جميع أسئلة الاستبيان التسعة (1–9).',
      missingQuestions: INV_SURVEY_QUESTIONS.map((q) => q.key),
    }
  }

  const answersObj = rawAnswers as Record<string, unknown>
  const missingQuestions: InvSurveyQuestionKey[] = []
  const normalizedAnswers = {} as InvSurveyAnswersMap

  for (const q of INV_SURVEY_QUESTIONS) {
    const option = resolveSurveyOption(answersObj[q.key])
    if (!option) {
      missingQuestions.push(q.key)
      continue
    }
    normalizedAnswers[q.key] = {
      optionKey: option.key,
      optionLabel: option.labelAr,
      count: 1,
    }
  }

  if (missingQuestions.length > 0) {
    const nums = missingQuestions.map((k) => k.slice(1)).join(', ')
    return {
      ok: false,
      message: `يرجى الإجابة على جميع أسئلة الاستبيان التسعة. الأسئلة المتبقية: ${nums}.`,
      missingQuestions,
    }
  }

  const initiativesSet = new Set<string>()
  if (Array.isArray(obj.initiatives)) {
    for (const item of obj.initiatives) {
      if (typeof item !== 'string') continue
      const clean = item.trim()
      if (!clean) continue
      // Allow official initiatives (or safe trimmed string up to 100 chars for forward compatibility)
      if (INITIATIVE_SET.has(clean) || clean.length <= 100) {
        initiativesSet.add(clean)
      }
    }
  }

  return {
    ok: true,
    value: {
      initiatives: Array.from(initiativesSet),
      answers: normalizedAnswers,
      suggestions: cleanOptionalText(obj.suggestions, 2000),
      adminMessage: cleanOptionalText(obj.adminMessage, 2000),
      newsChannel: cleanOptionalText(obj.newsChannel, 200),
      respondentName: cleanOptionalText(obj.respondentName, 200),
      respondentPhone: cleanOptionalText(obj.respondentPhone, 64),
    },
  }
}

export function validateConfirmReceiptInput(
  input: InvConfirmReceiptValidationInput,
): InvConfirmReceiptValidationResult {
  if (input.opType !== 'dispense' || input.status !== 'awaiting_receipt') {
    return {
      ok: false,
      missingField: 'operation_state',
      message: 'لا يمكن تأكيد الاستلام الورقي إلا لعمليات الصرف التي في حالة «بانتظار الاستلام».',
    }
  }
  if (!input.hasSignedReceiptAttachment) {
    return {
      ok: false,
      missingField: 'signed_receipt',
      message: 'يجب إرفاق صورة أو ملف PDF للمحضر الورقي الموقّع (signed_receipt) قبل تأكيد الاستلام.',
    }
  }
  const surveyCheck = validateAndNormalizeSurvey(input.survey)
  if (!surveyCheck.ok) {
    return {
      ok: false,
      missingField: 'survey',
      message: surveyCheck.message,
    }
  }
  return {
    ok: true,
    survey: surveyCheck.value,
  }
}

export function buildSurveyAnswersPayload(
  selected: Partial<Record<InvSurveyQuestionKey, InvSurveyOptionKey>>,
): Record<string, InvSurveyAnswerEntry> {
  const out: Record<string, InvSurveyAnswerEntry> = {}
  for (const q of INV_SURVEY_QUESTIONS) {
    const optKey = selected[q.key]
    if (!optKey) continue
    const opt = OPTION_BY_KEY.get(optKey)
    if (!opt) continue
    out[q.key] = {
      optionKey: opt.key,
      optionLabel: opt.labelAr,
      count: 1,
    }
  }
  return out
}

export interface InvSurveyAggregatableRecord {
  submissionSource?: string | null
  initiatives?: unknown
  answers?: unknown
  newsChannel?: string | null
}

function emptyOptionCounts(): Record<InvSurveyOptionKey, number> {
  return {
    strongly_agree: 0,
    agree: 0,
    unsure: 0,
    disagree: 0,
    strongly_disagree: 0,
  }
}

/**
 * Aggregates raw survey rows into exact per-option numeric counts (`+1` per selected answer),
 * overall satisfaction percentage ((strongly_agree + agree) / totalAnswers * 100),
 * and average Likert score (1..5).
 */
export function aggregateSurveySummary(
  yearNumber: number,
  rows: ReadonlyArray<InvSurveyAggregatableRecord>,
): InvSurveySummaryResponse {
  const questionStats = INV_SURVEY_QUESTIONS.map((q) => ({
    key: q.key,
    index: q.index,
    textAr: q.textAr,
    counts: emptyOptionCounts(),
    totalResponses: 0,
    satisfiedCount: 0,
    scoreSum: 0,
  }))

  const initiativesCounts: Record<string, number> = {}
  const newsChannelCounts: Record<string, number> = {}
  const bySource: Record<InvSurveySubmissionSource, number> = {
    staff_entry: 0,
    imam_direct: 0,
    imam_qr: 0,
  }

  let totalAnswers = 0
  let satisfiedAnswers = 0
  let totalScoreSum = 0

  for (const row of rows) {
    if (
      row.submissionSource === 'staff_entry'
      || row.submissionSource === 'imam_direct'
      || row.submissionSource === 'imam_qr'
    ) {
      bySource[row.submissionSource] += 1
    }

    if (Array.isArray(row.initiatives)) {
      for (const item of row.initiatives) {
        if (typeof item === 'string' && item.trim()) {
          const clean = item.trim()
          initiativesCounts[clean] = (initiativesCounts[clean] ?? 0) + 1
        }
      }
    }

    if (typeof row.newsChannel === 'string' && row.newsChannel.trim()) {
      const ch = row.newsChannel.trim()
      newsChannelCounts[ch] = (newsChannelCounts[ch] ?? 0) + 1
    }

    if (row.answers && typeof row.answers === 'object' && !Array.isArray(row.answers)) {
      const ansObj = row.answers as Record<string, unknown>
      for (const stat of questionStats) {
        const option = resolveSurveyOption(ansObj[stat.key])
        if (!option) continue
        const rawEntry = ansObj[stat.key]
        const weight =
          rawEntry
          && typeof rawEntry === 'object'
          && !Array.isArray(rawEntry)
          && typeof (rawEntry as Record<string, unknown>).count === 'number'
          && Number.isFinite((rawEntry as Record<string, unknown>).count)
          && ((rawEntry as Record<string, unknown>).count as number) > 0
            ? Math.round((rawEntry as Record<string, unknown>).count as number)
            : 1

        stat.counts[option.key] += weight
        stat.totalResponses += weight
        stat.scoreSum += option.score * weight
        totalAnswers += weight
        totalScoreSum += option.score * weight
        if (option.isSatisfied) {
          stat.satisfiedCount += weight
          satisfiedAnswers += weight
        }
      }
    }
  }

  const questions: InvSurveyQuestionSummary[] = questionStats.map((stat) => ({
    key: stat.key,
    index: stat.index,
    textAr: stat.textAr,
    totalResponses: stat.totalResponses,
    counts: stat.counts,
    satisfiedCount: stat.satisfiedCount,
    satisfactionPercent:
      stat.totalResponses > 0
        ? Number(((stat.satisfiedCount / stat.totalResponses) * 100).toFixed(1))
        : 0,
    averageScore:
      stat.totalResponses > 0
        ? Number((stat.scoreSum / stat.totalResponses).toFixed(2))
        : 0,
  }))

  return {
    yearNumber,
    totalSurveys: rows.length,
    totalAnswers,
    satisfiedAnswers,
    overallSatisfactionPercent:
      totalAnswers > 0
        ? Number(((satisfiedAnswers / totalAnswers) * 100).toFixed(1))
        : 0,
    averageScore:
      totalAnswers > 0
        ? Number((totalScoreSum / totalAnswers).toFixed(2))
        : 0,
    initiativesCounts,
    newsChannelCounts,
    bySource,
    questions,
  }
}

export function getSurveyOptionLabel(optionKey: InvSurveyOptionKey): string {
  return OPTION_BY_KEY.get(optionKey)?.labelAr ?? optionKey
}

export function getSurveyOptionByKey(optionKey: InvSurveyOptionKey): InvSurveyOptionDef | undefined {
  return OPTION_BY_KEY.get(optionKey)
}
