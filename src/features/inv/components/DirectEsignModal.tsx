import { useEffect, useMemo, useState } from 'react'
import {
  getInventoryErrorMessage,
  submitDirectInventoryEsign,
} from '../api/inventoryApi'
import { formatInvNumber, type InvOperationDto } from '../domain/contracts'
import { INV_ESIGN_DEFAULT_SIGNER_ROLE } from '../domain/esignSchema'
import {
  buildSurveyAnswersPayload,
  countAnsweredSurveyQuestions,
  INV_SURVEY_INITIATIVES,
  INV_SURVEY_NEWS_CHANNELS,
  INV_SURVEY_OPTIONS,
  INV_SURVEY_QUESTION_COUNT,
  INV_SURVEY_QUESTIONS,
  type InvSurveyDto,
  type InvSurveyOptionKey,
  type InvSurveyQuestionKey,
} from '../domain/surveySchema'
import { InvIcon } from './InvIcons'
import { SignaturePad } from './SignaturePad'

export function DirectEsignModal({
  operation,
  onClose,
  onSigned,
}: {
  operation: InvOperationDto
  onClose: () => void
  onSigned: (operation: InvOperationDto, survey: InvSurveyDto) => void
}) {
  const [signerName, setSignerName] = useState<string>(
    operation.imamName || operation.receiverName || '',
  )
  const [signerPhone, setSignerPhone] = useState<string>(operation.imamPhone || '')
  const [signerRole, setSignerRole] = useState<string>(INV_ESIGN_DEFAULT_SIGNER_ROLE)
  const [signatureData, setSignatureData] = useState<string | null>(null)

  // Survey state
  const [initiatives, setInitiatives] = useState<string[]>([])
  const [answers, setAnswers] = useState<Partial<Record<InvSurveyQuestionKey, InvSurveyOptionKey>>>(
    {},
  )
  const [newsChannel, setNewsChannel] = useState<string>('')
  const [suggestions, setSuggestions] = useState<string>('')
  const [adminMessage, setAdminMessage] = useState<string>('')

  const [submitting, setSubmitting] = useState<boolean>(false)
  const [submitError, setSubmitError] = useState<string>('')

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !submitting) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose, submitting])

  const answeredCount = countAnsweredSurveyQuestions(answers)
  const allQuestionsAnswered = answeredCount === INV_SURVEY_QUESTION_COUNT
  const hasSignerName = signerName.trim().length >= 2
  const hasSignature = Boolean(signatureData)
  const canSubmit = hasSignerName && hasSignature && allQuestionsAnswered && !submitting

  const disabledReason = useMemo(() => {
    if (!hasSignerName) return 'يرجى إدخال اسم الموقّع (الإمام / المستلم) أولاً.'
    if (!hasSignature) return 'يرجى رسم التوقيع الإلكتروني في لوحة التوقيع أولاً.'
    if (!allQuestionsAnswered) {
      return `متبقٍ ${INV_SURVEY_QUESTION_COUNT - answeredCount} سؤال من أصل ${INV_SURVEY_QUESTION_COUNT} لإكمال الاستبيان.`
    }
    return ''
  }, [hasSignerName, hasSignature, allQuestionsAnswered, answeredCount])

  function toggleInitiative(label: string) {
    setInitiatives((prev) =>
      prev.includes(label) ? prev.filter((item) => item !== label) : [...prev, label],
    )
  }

  function selectAnswer(qKey: InvSurveyQuestionKey, optionKey: InvSurveyOptionKey) {
    setAnswers((prev) => ({ ...prev, [qKey]: optionKey }))
    if (submitError) setSubmitError('')
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!canSubmit || !signatureData) return

    setSubmitting(true)
    setSubmitError('')
    try {
      const res = await submitDirectInventoryEsign(operation.id, {
        signerName: signerName.trim(),
        signerPhone: signerPhone.trim() || null,
        signerRole: signerRole.trim() || INV_ESIGN_DEFAULT_SIGNER_ROLE,
        signatureData,
        survey: {
          initiatives,
          answers: buildSurveyAnswersPayload(answers),
          respondentName: signerName.trim() || null,
          respondentPhone: signerPhone.trim() || null,
          newsChannel: newsChannel.trim() || null,
          suggestions: suggestions.trim() || null,
          adminMessage: adminMessage.trim() || null,
        },
      })
      onSigned(res.operation, res.survey)
    } catch (err) {
      setSubmitError(getInventoryErrorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  const progressPercent = Math.round((answeredCount / INV_SURVEY_QUESTION_COUNT) * 100)
  const isExternal = operation.dispenseScope === 'external'

  return (
    <div
      className="inv-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose()
      }}
    >
      <div
        className="inv-modal inv-receipt-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="inv-direct-esign-title"
      >
        <div className="inv-modal-header inv-receipt-modal-header">
          <div>
            <h2 id="inv-direct-esign-title">التوقيع الإلكتروني المباشر للإمام والاستبيان</h2>
            <p className="inv-receipt-subtitle">
              العملية <strong className="inv-num">{operation.operationCode}</strong>
              {operation.mosqueName ? ` — ${operation.mosqueName}` : ''}
              {operation.district ? ` (${operation.district})` : ''}
            </p>
          </div>
          <button
            type="button"
            className="inv-modal-close"
            aria-label="إغلاق"
            disabled={submitting}
            onClick={onClose}
          >
            <InvIcon name="close" size={18} />
          </button>
        </div>

        <form className="inv-receipt-form" onSubmit={handleSubmit} noValidate>
          <div className="inv-modal-body inv-receipt-body">
            {/* Scope & Operation Summary */}
            <div
              className={`inv-receipt-scope-banner ${isExternal ? 'is-external' : 'is-internal'}`}
              role="note"
            >
              <InvIcon name={isExternal ? 'alert' : 'checkCircle'} size={18} />
              <div>
                <strong>
                  {isExternal
                    ? 'صرف خارجي — لن يُخصم أي رصيد من المستودع عند التوقيع'
                    : 'صرف داخلي — سيتم خصم الكميات تلقائياً من رصيد المستودع فور اعتماد التوقيع'}
                </strong>
                <div className="inv-receipt-summary-meta">
                  <span>
                    عدد البنود:{' '}
                    <strong className="inv-num">{formatInvNumber(operation.items.length)}</strong>
                  </span>
                  {operation.operationDate && (
                    <span>
                      التاريخ: <strong className="inv-num">{operation.operationDate}</strong>
                    </span>
                  )}
                  {operation.notes && (
                    <span className="inv-receipt-notes-clear">
                      الملاحظات الحالية («{operation.notes}») ستُؤرشف في سجل التدقيق وتُفرّغ تلقائياً.
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Items Summary */}
            <div className="inv-esign-items-summary">
              <div className="inv-esign-items-summary-head">
                <strong>البنود المسلّمة للإمام</strong>
                <span className="inv-num inv-meta-text">
                  {formatInvNumber(operation.items.length)} بند
                </span>
              </div>
              <ul className="inv-esign-items-ul">
                {operation.items.map((line) => (
                  <li key={line.id} className="inv-esign-items-li">
                    <span className="inv-esign-item-name">{line.itemNameAr}</span>
                    <span className="inv-esign-item-qty">
                      <strong className="inv-num">{formatInvNumber(line.quantity)}</strong>{' '}
                      <span>{line.unit}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Section 1: Signer Details & Touch Signature Pad */}
            <section className="inv-receipt-section" aria-labelledby="inv-direct-sec1">
              <div className="inv-receipt-section-head">
                <div className={`inv-receipt-step-badge${hasSignerName && hasSignature ? ' is-done' : ''}`}>
                  1
                </div>
                <div className="inv-receipt-section-title">
                  <h3 id="inv-direct-sec1">بيانات المستلم والتوقيع الإلكتروني (إلزامي)</h3>
                  <p>سلّم الجهاز للإمام أو المستلم للتوقيع مباشرة بالإصبع أو القلم</p>
                </div>
                <span
                  className={`inv-receipt-check-pill ${
                    hasSignerName && hasSignature ? 'is-done' : 'is-required'
                  }`}
                >
                  {hasSignerName && hasSignature ? 'التوقيع جاهز ✓' : 'مطلوب'}
                </span>
              </div>

              <div className="inv-esign-signer-grid">
                <label className="inv-field">
                  <span>اسم المستلم / الإمام (إلزامي)</span>
                  <input
                    type="text"
                    value={signerName}
                    onChange={(e) => {
                      setSignerName(e.target.value)
                      if (submitError) setSubmitError('')
                    }}
                    placeholder="مثال: الشيخ عبدالله الحربي"
                    maxLength={200}
                    required
                    disabled={submitting}
                  />
                </label>

                <label className="inv-field">
                  <span>الصفة</span>
                  <input
                    type="text"
                    value={signerRole}
                    onChange={(e) => setSignerRole(e.target.value)}
                    placeholder={INV_ESIGN_DEFAULT_SIGNER_ROLE}
                    maxLength={120}
                    disabled={submitting}
                  />
                </label>

                <label className="inv-field">
                  <span>رقم الجوال (اختياري)</span>
                  <input
                    type="tel"
                    inputMode="tel"
                    dir="ltr"
                    className="inv-num"
                    value={signerPhone}
                    onChange={(e) => setSignerPhone(e.target.value)}
                    placeholder="05XXXXXXXX"
                    maxLength={64}
                    disabled={submitting}
                  />
                </label>
              </div>

              <SignaturePad
                disabled={submitting}
                height={185}
                onChange={(url) => {
                  setSignatureData(url)
                  if (submitError) setSubmitError('')
                }}
                label="توقيع الإمام / المستلم"
              />
            </section>

            {/* Section 2: 9-Question Electronic Satisfaction Survey */}
            <section className="inv-receipt-section" aria-labelledby="inv-direct-sec2">
              <div className="inv-receipt-section-head">
                <div className={`inv-receipt-step-badge${allQuestionsAnswered ? ' is-done' : ''}`}>
                  2
                </div>
                <div className="inv-receipt-section-title">
                  <h3 id="inv-direct-sec2">الاستبيان الإلكتروني لرضا المستفيد (إلزامي)</h3>
                  <p>يجب الإجابة على جميع الأسئلة التسعة (1 إلى 9) لإتمام الاستلام</p>
                </div>
                <span
                  className={`inv-receipt-check-pill inv-num ${
                    allQuestionsAnswered ? 'is-done' : 'is-progress'
                  }`}
                >
                  تمت الإجابة على {answeredCount} / {INV_SURVEY_QUESTION_COUNT}
                </span>
              </div>

              <div className="inv-survey-progress-wrap" aria-hidden="true">
                <div className="inv-survey-progress-bar">
                  <div
                    className="inv-survey-progress-fill"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <span className="inv-survey-progress-pct inv-num">{progressPercent}%</span>
              </div>

              {/* Initiatives */}
              <div className="inv-survey-block">
                <div className="inv-survey-block-label">
                  المبادرات التي تم الاستفادة منها (اختيار متعدد):
                </div>
                <div className="inv-survey-chips">
                  {INV_SURVEY_INITIATIVES.map((label) => {
                    const active = initiatives.includes(label)
                    return (
                      <button
                        key={label}
                        type="button"
                        className={`inv-survey-chip${active ? ' is-selected' : ''}`}
                        aria-pressed={active}
                        disabled={submitting}
                        onClick={() => toggleInitiative(label)}
                      >
                        {active && <InvIcon name="check" size={13} />}
                        <span>{label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* 9 Required Questions */}
              <div className="inv-survey-questions">
                {INV_SURVEY_QUESTIONS.map((q) => {
                  const chosen = answers[q.key]
                  return (
                    <div
                      key={q.key}
                      className={`inv-survey-q-card${chosen ? ' is-answered' : ''}`}
                      role="group"
                      aria-labelledby={`inv-direct-q-${q.key}`}
                    >
                      <div className="inv-survey-q-head" id={`inv-direct-q-${q.key}`}>
                        <span className="inv-survey-q-num inv-num">{q.index}</span>
                        <span className="inv-survey-q-text">{q.textAr}</span>
                      </div>
                      <div className="inv-survey-options">
                        {INV_SURVEY_OPTIONS.map((opt) => {
                          const isSelected = chosen === opt.key
                          return (
                            <button
                              key={opt.key}
                              type="button"
                              className={`inv-survey-opt-btn inv-survey-opt-btn--${opt.key}${
                                isSelected ? ' is-selected' : ''
                              }`}
                              aria-pressed={isSelected}
                              disabled={submitting}
                              onClick={() => selectAnswer(q.key, opt.key)}
                            >
                              {opt.labelAr}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Optional News Channel & Notes */}
              <div className="inv-survey-block">
                <div className="inv-survey-block-label">
                  وسيلة متابعة أخبار الجمعية (اختياري):
                </div>
                <div className="inv-survey-chips">
                  {INV_SURVEY_NEWS_CHANNELS.map((ch) => {
                    const active = newsChannel === ch
                    return (
                      <button
                        key={ch}
                        type="button"
                        className={`inv-survey-chip${active ? ' is-selected' : ''}`}
                        aria-pressed={active}
                        disabled={submitting}
                        onClick={() => setNewsChannel(active ? '' : ch)}
                      >
                        {ch}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="inv-survey-block inv-survey-details-grid">
                <label className="inv-field">
                  <span>مقترحات لتحسين الخدمة (اختياري)</span>
                  <textarea
                    rows={2}
                    value={suggestions}
                    onChange={(e) => setSuggestions(e.target.value)}
                    placeholder="أي مقترحات يود المستفيد تسجيلها…"
                    maxLength={2000}
                    disabled={submitting}
                  />
                </label>

                <label className="inv-field">
                  <span>رسالة للإدارة (اختياري)</span>
                  <textarea
                    rows={2}
                    value={adminMessage}
                    onChange={(e) => setAdminMessage(e.target.value)}
                    placeholder="رسالة أو شكر لإدارة الجمعية…"
                    maxLength={2000}
                    disabled={submitting}
                  />
                </label>
              </div>
            </section>

            {submitError && (
              <div className="inv-form-error" role="alert">
                {submitError}
              </div>
            )}
          </div>

          <div className="inv-modal-footer inv-receipt-footer">
            {disabledReason && (
              <span className="inv-receipt-disabled-reason" role="status">
                {disabledReason}
              </span>
            )}
            <div className="inv-receipt-footer-actions">
              <button
                type="button"
                className="inv-btn inv-btn--outline"
                disabled={submitting}
                onClick={onClose}
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="inv-btn inv-btn--emerald"
                disabled={!canSubmit}
              >
                <InvIcon name="penTool" size={16} />
                <span>
                  {submitting ? 'جارٍ اعتماد التوقيع والاستلام…' : 'اعتماد التوقيع والاستلام ✓'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
