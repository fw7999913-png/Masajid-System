import { useEffect, useMemo, useRef, useState } from 'react'
import {
  confirmInventoryReceipt,
  getInventoryAttachmentFileUrl,
  getInventoryErrorMessage,
  uploadInventoryAttachment,
} from '../api/inventoryApi'
import {
  formatInvFileSize,
  formatInvNumber,
  type InvAttachmentDto,
  type InvOperationDto,
} from '../domain/contracts'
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

const MAX_FILE_BYTES = 10 * 1024 * 1024
const ACCEPTED_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
])

function isImageMime(mime: string | null | undefined, fileName: string): boolean {
  if (mime?.startsWith('image/')) return true
  return /\.(jpe?g|png|webp)$/i.test(fileName)
}

export function ConfirmReceiptModal({
  operation,
  onClose,
  onConfirmed,
}: {
  operation: InvOperationDto
  onClose: () => void
  onConfirmed: (operation: InvOperationDto, survey: InvSurveyDto) => void
}) {
  const existingSignedReceipts = useMemo(
    () => operation.attachments.filter((att) => att.attachmentType === 'signed_receipt'),
    [operation.attachments],
  )

  const [signedAttachments, setSignedAttachments] = useState<InvAttachmentDto[]>(
    existingSignedReceipts,
  )
  const [selectedAttachmentId, setSelectedAttachmentId] = useState<string>(
    existingSignedReceipts[0]?.id ?? '',
  )
  const [uploading, setUploading] = useState<boolean>(false)
  const [uploadError, setUploadError] = useState<string>('')
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null)
  const [localPreviewName, setLocalPreviewName] = useState<string | null>(null)
  const [localPreviewSize, setLocalPreviewSize] = useState<number | null>(null)

  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Survey state
  const [initiatives, setInitiatives] = useState<string[]>([])
  const [answers, setAnswers] = useState<Partial<Record<InvSurveyQuestionKey, InvSurveyOptionKey>>>({})
  const [respondentName, setRespondentName] = useState<string>(operation.imamName ?? '')
  const [respondentPhone, setRespondentPhone] = useState<string>(operation.imamPhone ?? '')
  const [newsChannel, setNewsChannel] = useState<string>('')
  const [suggestions, setSuggestions] = useState<string>('')
  const [adminMessage, setAdminMessage] = useState<string>('')

  const [submitting, setSubmitting] = useState<boolean>(false)
  const [submitError, setSubmitError] = useState<string>('')

  // Clean up object URL on unmount or replacement
  useEffect(() => {
    return () => {
      if (localPreviewUrl) {
        URL.revokeObjectURL(localPreviewUrl)
      }
    }
  }, [localPreviewUrl])

  // Escape closes modal when idle
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !submitting && !uploading) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose, submitting, uploading])

  const answeredCount = countAnsweredSurveyQuestions(answers)
  const allQuestionsAnswered = answeredCount === INV_SURVEY_QUESTION_COUNT
  const hasSignedReceipt = Boolean(selectedAttachmentId)
  const canSubmit = hasSignedReceipt && allQuestionsAnswered && !uploading && !submitting

  const selectedAttachment = useMemo(
    () => signedAttachments.find((att) => att.id === selectedAttachmentId) ?? null,
    [signedAttachments, selectedAttachmentId],
  )

  const disabledReason = useMemo(() => {
    if (uploading) return 'جارٍ رفع المحضر الموقّع…'
    if (!hasSignedReceipt && !allQuestionsAnswered) {
      return `يلزم إرفاق المحضر الورقي الموقّع وإكمال الأسئلة التسعة (${answeredCount} / ${INV_SURVEY_QUESTION_COUNT}).`
    }
    if (!hasSignedReceipt) {
      return 'يلزم إرفاق المحضر الورقي الموقّع (صورة أو PDF) قبل التأكيد.'
    }
    if (!allQuestionsAnswered) {
      return `متبقٍ ${INV_SURVEY_QUESTION_COUNT - answeredCount} سؤال من أصل ${INV_SURVEY_QUESTION_COUNT} لإكمال الاستبيان.`
    }
    return ''
  }, [uploading, hasSignedReceipt, allQuestionsAnswered, answeredCount])

  async function handleFileSelected(file: File | null) {
    if (!file) return
    setUploadError('')
    setSubmitError('')

    if (file.size > MAX_FILE_BYTES) {
      setUploadError('حجم الملف يتجاوز الحد الأقصى المسموح (10 MB).')
      return
    }
    const extOk = /\.(jpe?g|png|webp|pdf)$/i.test(file.name)
    if (file.type && !ACCEPTED_TYPES.has(file.type) && !extOk) {
      setUploadError('صيغة الملف غير مدعومة. المسموح فقط: JPG, PNG, WebP, PDF.')
      return
    }

    if (localPreviewUrl) {
      URL.revokeObjectURL(localPreviewUrl)
    }
    const preview = file.type.startsWith('image/') || /\.(jpe?g|png|webp)$/i.test(file.name)
      ? URL.createObjectURL(file)
      : null
    setLocalPreviewUrl(preview)
    setLocalPreviewName(file.name)
    setLocalPreviewSize(file.size)

    setUploading(true)
    try {
      const uploaded = await uploadInventoryAttachment(operation.id, file, 'signed_receipt')
      setSignedAttachments((prev) => [uploaded, ...prev.filter((a) => a.id !== uploaded.id)])
      setSelectedAttachmentId(uploaded.id)
    } catch (err) {
      setUploadError(getInventoryErrorMessage(err))
      if (preview) {
        URL.revokeObjectURL(preview)
      }
      setLocalPreviewUrl(null)
      setLocalPreviewName(null)
      setLocalPreviewSize(null)
    } finally {
      setUploading(false)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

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
    if (!canSubmit) return

    setSubmitting(true)
    setSubmitError('')
    try {
      const res = await confirmInventoryReceipt(operation.id, {
        signedReceiptAttachmentId: selectedAttachmentId,
        survey: {
          initiatives,
          answers: buildSurveyAnswersPayload(answers),
          respondentName: respondentName.trim() || null,
          respondentPhone: respondentPhone.trim() || null,
          newsChannel: newsChannel.trim() || null,
          suggestions: suggestions.trim() || null,
          adminMessage: adminMessage.trim() || null,
        },
      })
      onConfirmed(res.operation, res.survey)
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
        if (e.target === e.currentTarget && !submitting && !uploading) onClose()
      }}
    >
      <div
        className="inv-modal inv-receipt-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="inv-confirm-receipt-title"
      >
        <div className="inv-modal-header inv-receipt-modal-header">
          <div>
            <h2 id="inv-confirm-receipt-title">
              تأكيد تم الاستلام الورقي والاستبيان
            </h2>
            <p className="inv-receipt-subtitle">
              العملية <strong className="inv-num">{operation.operationCode}</strong>
              {operation.mosqueName ? ` — ${operation.mosqueName}` : ''}
            </p>
          </div>
          <button
            type="button"
            className="inv-modal-close"
            aria-label="إغلاق"
            disabled={submitting || uploading}
            onClick={onClose}
          >
            <InvIcon name="close" size={18} />
          </button>
        </div>

        <form className="inv-receipt-form" onSubmit={handleSubmit} noValidate>
          <div className="inv-modal-body inv-receipt-body">
            {/* Operation Summary Banner */}
            <div
              className={`inv-receipt-scope-banner ${
                isExternal ? 'is-external' : 'is-internal'
              }`}
              role="note"
            >
              <InvIcon name={isExternal ? 'alert' : 'checkCircle'} size={18} />
              <div>
                <strong>
                  {isExternal
                    ? 'صرف خارجي — لن يُخصم أي رصيد من المستودع'
                    : 'صرف داخلي — سيتم خصم الكميات تلقائياً من رصيد المستودع عند التأكيد'}
                </strong>
                <div className="inv-receipt-summary-meta">
                  <span>
                    عدد البنود:{' '}
                    <strong className="inv-num">{formatInvNumber(operation.items.length)}</strong>
                  </span>
                  {operation.mosqueName && <span>المسجد / الجهة: {operation.mosqueName}</span>}
                  {operation.notes && (
                    <span className="inv-receipt-notes-clear">
                      الملاحظات الحالية («{operation.notes}») ستُحفظ في سجل التدقيق وتُفرّغ تلقائياً عند الإتمام.
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Section 1: Signed Receipt Attachment (Mandatory) */}
            <section className="inv-receipt-section" aria-labelledby="inv-receipt-sec1">
              <div className="inv-receipt-section-head">
                <div className="inv-receipt-step-badge is-active">1</div>
                <div className="inv-receipt-section-title">
                  <h3 id="inv-receipt-sec1">إرفاق المحضر الورقي الموقّع (إلزامي)</h3>
                  <p>ارفع صورة أو ملف PDF واضحاً للمحضر الموقّع (حتى 10 MB)</p>
                </div>
                <span
                  className={`inv-receipt-check-pill ${
                    hasSignedReceipt ? 'is-done' : 'is-required'
                  }`}
                >
                  {hasSignedReceipt ? 'تم الإرفاق ✓' : 'مطلوب'}
                </span>
              </div>

              <div className="inv-receipt-upload-zone">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
                  className="inv-sr-only"
                  id={`inv-signed-receipt-${operation.id}`}
                  disabled={uploading || submitting}
                  onChange={(e) => void handleFileSelected(e.target.files?.[0] ?? null)}
                />
                <label
                  htmlFor={`inv-signed-receipt-${operation.id}`}
                  className={`inv-btn inv-btn--outline inv-receipt-upload-btn${
                    uploading || submitting ? ' is-disabled' : ''
                  }`}
                >
                  <InvIcon name="upload" size={17} />
                  <span>
                    {uploading
                      ? 'جارٍ رفع المحضر…'
                      : hasSignedReceipt
                        ? 'رفع نسخة أخرى من المحضر الموقّع'
                        : 'اختيار صورة أو PDF للمحضر الموقّع'}
                  </span>
                </label>

                {localPreviewUrl && (
                  <div className="inv-receipt-preview-box">
                    <img
                      src={localPreviewUrl}
                      alt={localPreviewName ?? 'معاينة المحضر الموقّع'}
                      className="inv-receipt-preview-img"
                    />
                    <div className="inv-receipt-preview-info">
                      <strong>{localPreviewName}</strong>
                      {localPreviewSize !== null && (
                        <span className="inv-num inv-meta-text">
                          {formatInvFileSize(localPreviewSize)}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {uploadError && (
                  <div className="inv-form-error" role="alert">
                    {uploadError}
                  </div>
                )}

                {signedAttachments.length > 0 && (
                  <div className="inv-receipt-att-list" role="radiogroup" aria-label="المرفقات الموقّعة المتاحة">
                    {signedAttachments.map((att) => {
                      const isSelected = att.id === selectedAttachmentId
                      return (
                        <div
                          key={att.id}
                          className={`inv-receipt-att-item${isSelected ? ' is-selected' : ''}`}
                        >
                          <label className="inv-receipt-att-radio">
                            <input
                              type="radio"
                              name={`signed-att-${operation.id}`}
                              checked={isSelected}
                              disabled={submitting}
                              onChange={() => setSelectedAttachmentId(att.id)}
                            />
                            <InvIcon name="paperclip" size={15} />
                            <span className="inv-receipt-att-name">{att.fileName}</span>
                            {att.fileSize !== null && (
                              <span className="inv-num inv-meta-text">
                                ({formatInvFileSize(att.fileSize)})
                              </span>
                            )}
                          </label>
                          <a
                            href={getInventoryAttachmentFileUrl(att.id)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inv-receipt-att-link"
                          >
                            <span>معاينة</span>
                            <InvIcon name="externalLink" size={13} />
                          </a>
                        </div>
                      )
                    })}
                  </div>
                )}

                {selectedAttachment && !localPreviewUrl && isImageMime(selectedAttachment.mimeType, selectedAttachment.fileName) && (
                  <div className="inv-receipt-preview-box">
                    <img
                      src={getInventoryAttachmentFileUrl(selectedAttachment.id)}
                      alt={selectedAttachment.fileName}
                      className="inv-receipt-preview-img"
                    />
                    <div className="inv-receipt-preview-info">
                      <strong>{selectedAttachment.fileName}</strong>
                      <span className="inv-num inv-meta-text">
                        {formatInvFileSize(selectedAttachment.fileSize)}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </section>

            {/* Section 2: Electronic Satisfaction Survey (Mandatory 9 Questions) */}
            <section className="inv-receipt-section" aria-labelledby="inv-receipt-sec2">
              <div className="inv-receipt-section-head">
                <div className={`inv-receipt-step-badge${allQuestionsAnswered ? ' is-done' : ' is-active'}`}>
                  2
                </div>
                <div className="inv-receipt-section-title">
                  <h3 id="inv-receipt-sec2">الاستبيان الإلكتروني (تعبئة الموظف — إلزامي)</h3>
                  <p>قياس رضا المستفيد — يجب الإجابة على جميع الأسئلة من 1 إلى 9</p>
                </div>
                <span
                  className={`inv-receipt-check-pill inv-num ${
                    allQuestionsAnswered ? 'is-done' : 'is-progress'
                  }`}
                >
                  تمت الإجابة على {answeredCount} / {INV_SURVEY_QUESTION_COUNT}
                </span>
              </div>

              {/* Progress Bar */}
              <div className="inv-survey-progress-wrap" aria-hidden="true">
                <div className="inv-survey-progress-bar">
                  <div
                    className="inv-survey-progress-fill"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <span className="inv-survey-progress-pct inv-num">{progressPercent}%</span>
              </div>

              {/* Initiatives Multi-select */}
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

              {/* 9 Required Likert Questions */}
              <div className="inv-survey-questions">
                {INV_SURVEY_QUESTIONS.map((q) => {
                  const chosen = answers[q.key]
                  return (
                    <div
                      key={q.key}
                      className={`inv-survey-q-card${chosen ? ' is-answered' : ''}`}
                      role="group"
                      aria-labelledby={`inv-survey-q-label-${q.key}`}
                    >
                      <div className="inv-survey-q-head" id={`inv-survey-q-label-${q.key}`}>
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

              {/* Beneficiary Details & Optional Feedback */}
              <div className="inv-survey-block inv-survey-details-grid">
                <label className="inv-field">
                  <span>اسم المستفيد / الإمام</span>
                  <input
                    type="text"
                    value={respondentName}
                    onChange={(e) => setRespondentName(e.target.value)}
                    placeholder="مثال: الشيخ عبدالله الحربي"
                    maxLength={200}
                    disabled={submitting}
                  />
                </label>

                <label className="inv-field">
                  <span>جوال المستفيد</span>
                  <input
                    type="tel"
                    inputMode="tel"
                    dir="ltr"
                    className="inv-num"
                    value={respondentPhone}
                    onChange={(e) => setRespondentPhone(e.target.value)}
                    placeholder="05XXXXXXXX"
                    maxLength={64}
                    disabled={submitting}
                  />
                </label>
              </div>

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
                <input
                  type="text"
                  className="inv-survey-news-input"
                  value={newsChannel}
                  onChange={(e) => setNewsChannel(e.target.value)}
                  placeholder="أو اكتب وسيلة أخرى…"
                  maxLength={200}
                  disabled={submitting}
                />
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
                disabled={submitting || uploading}
                onClick={onClose}
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="inv-btn inv-btn--emerald"
                disabled={!canSubmit}
              >
                <InvIcon name="checkCircle" size={17} />
                <span>
                  {submitting
                    ? 'جارٍ الحفظ وتأكيد الاستلام…'
                    : 'حفظ الاستبيان وتأكيد الاستلام ✓'}
                </span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
}
