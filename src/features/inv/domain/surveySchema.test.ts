import { describe, expect, it } from 'vitest'
import {
  aggregateSurveySummary,
  buildSurveyAnswersPayload,
  countAnsweredSurveyQuestions,
  INV_SURVEY_INITIATIVES,
  INV_SURVEY_OPTIONS,
  INV_SURVEY_QUESTIONS,
  validateAndNormalizeSurvey,
  validateConfirmReceiptInput,
  type InvSurveyOptionKey,
  type InvSurveyQuestionKey,
} from './surveySchema'

function buildAllAnswers(
  optionKey: InvSurveyOptionKey = 'strongly_agree',
): Record<InvSurveyQuestionKey, InvSurveyOptionKey> {
  return {
    q1: optionKey,
    q2: optionKey,
    q3: optionKey,
    q4: optionKey,
    q5: optionKey,
    q6: optionKey,
    q7: optionKey,
    q8: optionKey,
    q9: optionKey,
  }
}

describe('INV Survey Schema & Confirm Receipt Validation (Batch 6)', () => {
  it('defines exact 9 survey questions, 5 Likert options, and 7 initiatives', () => {
    expect(INV_SURVEY_QUESTIONS).toHaveLength(9)
    expect(INV_SURVEY_QUESTIONS.map((q) => q.key)).toEqual([
      'q1',
      'q2',
      'q3',
      'q4',
      'q5',
      'q6',
      'q7',
      'q8',
      'q9',
    ])
    expect(INV_SURVEY_OPTIONS.map((o) => o.labelAr)).toEqual([
      'أوافق بشدة',
      'أوافق',
      'غير متأكد',
      'لا أوافق',
      'لا أوافق بشدة',
    ])
    expect(INV_SURVEY_INITIATIVES).toEqual([
      'فرش',
      'صوتيات',
      'عناية',
      'شطاف حلزوني',
      'صيانة',
      'مصاحف',
      'جهاز تعطير',
    ])
  })

  it('rejects confirm-receipt when signed_receipt attachment is missing', () => {
    const res = validateConfirmReceiptInput({
      opType: 'dispense',
      status: 'awaiting_receipt',
      hasSignedReceiptAttachment: false,
      survey: {
        initiatives: ['مصاحف'],
        answers: buildSurveyAnswersPayload(buildAllAnswers('agree')),
      },
    })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.missingField).toBe('signed_receipt')
      expect(res.message).toContain('signed_receipt')
    }
  })

  it('rejects confirm-receipt when operation is not dispense awaiting_receipt', () => {
    const supplyRes = validateConfirmReceiptInput({
      opType: 'supply',
      status: 'awaiting_receipt',
      hasSignedReceiptAttachment: true,
      survey: { answers: buildAllAnswers() },
    })
    expect(supplyRes.ok).toBe(false)
    if (!supplyRes.ok) expect(supplyRes.missingField).toBe('operation_state')

    const pendingRes = validateConfirmReceiptInput({
      opType: 'dispense',
      status: 'pending_approval',
      hasSignedReceiptAttachment: true,
      survey: { answers: buildAllAnswers() },
    })
    expect(pendingRes.ok).toBe(false)
    if (!pendingRes.ok) expect(pendingRes.missingField).toBe('operation_state')
  })

  it('rejects survey when any of the 9 questions is missing or invalid', () => {
    const partial = buildAllAnswers('strongly_agree') as Partial<Record<InvSurveyQuestionKey, InvSurveyOptionKey>>
    delete partial.q4
    delete partial.q9

    expect(countAnsweredSurveyQuestions(partial)).toBe(7)

    const res = validateConfirmReceiptInput({
      opType: 'dispense',
      status: 'awaiting_receipt',
      hasSignedReceiptAttachment: true,
      survey: {
        initiatives: ['صيانة'],
        answers: partial,
      },
    })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.missingField).toBe('survey')
      expect(res.message).toContain('4')
      expect(res.message).toContain('9')
    }

    const invalidOpt = validateAndNormalizeSurvey({
      answers: {
        ...buildAllAnswers('agree'),
        q3: 'unknown_option',
      },
    })
    expect(invalidOpt.ok).toBe(false)
    if (!invalidOpt.ok) {
      expect(invalidOpt.missingQuestions).toEqual(['q3'])
    }
  })

  it('normalizes valid answers with exact numeric count: 1 for Excel aggregation', () => {
    const res = validateConfirmReceiptInput({
      opType: 'dispense',
      status: 'awaiting_receipt',
      hasSignedReceiptAttachment: true,
      survey: {
        initiatives: ['مصاحف', 'عناية', 'مصاحف'],
        answers: buildAllAnswers('strongly_agree'),
        suggestions: '  خدمة سريعة ومميزة  ',
        adminMessage: '  جزاكم الله خيراً  ',
        newsChannel: 'واتساب',
        respondentName: '  الشيخ عبدالله الحربي  ',
        respondentPhone: '0501234567',
      },
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.survey.initiatives).toEqual(['مصاحف', 'عناية'])
      expect(res.survey.suggestions).toBe('خدمة سريعة ومميزة')
      expect(res.survey.adminMessage).toBe('جزاكم الله خيراً')
      expect(res.survey.newsChannel).toBe('واتساب')
      expect(res.survey.respondentName).toBe('الشيخ عبدالله الحربي')
      expect(res.survey.respondentPhone).toBe('0501234567')
      for (const q of INV_SURVEY_QUESTIONS) {
        expect(res.survey.answers[q.key]).toEqual({
          optionKey: 'strongly_agree',
          optionLabel: 'أوافق بشدة',
          count: 1,
        })
      }
    }
  })

  it('aggregates numeric counts (+1 per selected answer) and calculates overall satisfaction percentage accurately', () => {
    const survey1Answers = buildSurveyAnswersPayload({
      q1: 'strongly_agree',
      q2: 'strongly_agree',
      q3: 'agree',
      q4: 'strongly_agree',
      q5: 'agree',
      q6: 'strongly_agree',
      q7: 'agree',
      q8: 'unsure',
      q9: 'strongly_agree',
    })
    const survey2Answers = buildSurveyAnswersPayload({
      q1: 'agree',
      q2: 'disagree',
      q3: 'strongly_agree',
      q4: 'strongly_agree',
      q5: 'strongly_disagree',
      q6: 'agree',
      q7: 'unsure',
      q8: 'strongly_agree',
      q9: 'agree',
    })

    const summary = aggregateSurveySummary(2026, [
      {
        submissionSource: 'staff_entry',
        initiatives: ['مصاحف', 'صيانة'],
        newsChannel: 'واتساب',
        answers: survey1Answers,
      },
      {
        submissionSource: 'imam_qr',
        initiatives: ['مصاحف', 'عناية'],
        newsChannel: 'واتساب',
        answers: survey2Answers,
      },
    ])

    expect(summary.yearNumber).toBe(2026)
    expect(summary.totalSurveys).toBe(2)
    expect(summary.totalAnswers).toBe(18)
    // Satisfied answers:
    // survey1: 8 (all except q8 unsure)
    // survey2: 6 (q1 agree, q3 sa, q4 sa, q6 agree, q8 sa, q9 agree)
    // Total satisfied = 14 / 18 = 77.8%
    expect(summary.satisfiedAnswers).toBe(14)
    expect(summary.overallSatisfactionPercent).toBe(77.8)

    expect(summary.bySource).toEqual({
      staff_entry: 1,
      imam_direct: 0,
      imam_qr: 1,
    })
    expect(summary.initiativesCounts).toEqual({
      مصاحف: 2,
      صيانة: 1,
      عناية: 1,
    })
    expect(summary.newsChannelCounts).toEqual({
      واتساب: 2,
    })

    const q1 = summary.questions.find((q) => q.key === 'q1')!
    expect(q1.counts.strongly_agree).toBe(1)
    expect(q1.counts.agree).toBe(1)
    expect(q1.counts.unsure).toBe(0)
    expect(q1.counts.disagree).toBe(0)
    expect(q1.counts.strongly_disagree).toBe(0)
    expect(q1.satisfactionPercent).toBe(100)
    expect(q1.averageScore).toBe(4.5)

    const q2 = summary.questions.find((q) => q.key === 'q2')!
    expect(q2.counts.strongly_agree).toBe(1)
    expect(q2.counts.disagree).toBe(1)
    expect(q2.satisfactionPercent).toBe(50)
    expect(q2.averageScore).toBe(3.5)
  })
})
