import { useEffect, useMemo, useState } from 'react'
import { useParams } from 'react-router'
import {
  fetchPublicInventoryEsignSession,
  getInventoryErrorMessage,
  submitPublicInventoryEsign,
} from '../api/inventoryApi'
import { formatInvDateTime, formatInvNumber } from '../domain/contracts'
import {
  INV_ESIGN_DEFAULT_SIGNER_ROLE,
  type InvPublicEsignSessionResponse,
  type InvPublicEsignSubmitResponse,
} from '../domain/esignSchema'
import {
  buildSurveyAnswersPayload,
  countAnsweredSurveyQuestions,
  INV_SURVEY_INITIATIVES,
  INV_SURVEY_NEWS_CHANNELS,
  INV_SURVEY_OPTIONS,
  INV_SURVEY_QUESTION_COUNT,
  INV_SURVEY_QUESTIONS,
  type InvSurveyOptionKey,
  type InvSurveyQuestionKey,
} from '../domain/surveySchema'
import { InvIcon } from './InvIcons'
import { SignaturePad } from './SignaturePad'
import '../styles/inventory.css'

export default function PublicEsignPage() {
  const { token = '' } = useParams<{ token: string }>()
  const trimmedToken = token.trim()

  const [session, setSession] = useState<InvPublicEsignSessionResponse | null>(() =>
    trimmedToken ? null : { status: 'not_found' },
  )
  const [loading, setLoading] = useState<boolean>(() => Boolean(trimmedToken))
  const [loadError, setLoadError] = useState<string>('')

  // Form state
  const [signerName, setSignerName] = useState<string>('')
  const [signerRole, setSignerRole] = useState<string>(INV_ESIGN_DEFAULT_SIGNER_ROLE)
  const [signerPhone, setSignerPhone] = useState<string>('')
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
  const [submittedResult, setSubmittedResult] = useState<InvPublicEsignSubmitResponse | null>(null)

  useEffect(() => {
    if (!trimmedToken) return
    const controller = new AbortController()
    let alive = true

    async function load() {
      setLoading(true)
      setLoadError('')
      try {
        const res = await fetchPublicInventoryEsignSession(trimmedToken, controller.signal)
        if (!alive || controller.signal.aborted) return
        setSession(res)
        if (res.status === 'valid') {
          setSignerName(res.operation.imamName || '')
          setSignerPhone(res.operation.imamPhone || '')
          setSignerRole(INV_ESIGN_DEFAULT_SIGNER_ROLE)
        }
      } catch (err) {
        if (!alive || controller.signal.aborted) return
        setLoadError(getInventoryErrorMessage(err))
      } finally {
        if (alive && !controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    void load()
    return () => {
      alive = false
      controller.abort()
    }
  }, [trimmedToken])

  const answeredCount = countAnsweredSurveyQuestions(answers)
  const allQuestionsAnswered = answeredCount === INV_SURVEY_QUESTION_COUNT
  const hasSignerName = signerName.trim().length >= 2
  const hasSignature = Boolean(signatureData)
  const canSubmit = hasSignerName && hasSignature && allQuestionsAnswered && !submitting
  const progressPercent = Math.round((answeredCount / INV_SURVEY_QUESTION_COUNT) * 100)

  const disabledReason = useMemo(() => {
    if (!hasSignerName) return 'يرجى إدخال اسم الموقّع (الإمام / المستلم) أولاً.'
    if (!hasSignature) return 'يرجى رسم التوقيع داخل لوحة التوقيع باللمس أولاً.'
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
      const result = await submitPublicInventoryEsign(token, {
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
      setSubmittedResult(result)
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (err) {
      setSubmitError(getInventoryErrorMessage(err))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="inv-shell inv-public-esign-shell" dir="rtl" lang="ar">
      {/* Branded Standalone Header */}
      <header className="inv-public-header">
        <div className="inv-public-header-inner">
          <div className="inv-public-brand">
            <span className="inv-public-brand-icon" aria-hidden="true">
              <InvIcon name="warehouse" size={22} />
            </span>
            <div>
              <h1>جمعية عمارة بيوت الله — المدينة المنورة</h1>
              <p>تأكيد استلام مستلزمات المسجد والتوقيع الإلكتروني</p>
            </div>
          </div>
        </div>
      </header>

      <main className="inv-public-main">
        {loading ? (
          <section className="inv-public-card inv-public-state" role="status" aria-live="polite">
            <div className="inv-skeleton-bar" style={{ inlineSize: '55%' }} />
            <div className="inv-skeleton-bar" style={{ inlineSize: '82%' }} />
            <div className="inv-skeleton-bar" style={{ inlineSize: '68%' }} />
            <p>جارٍ التحقق من رابط التوقيع وتحميل بيانات التسليم…</p>
          </section>
        ) : loadError ? (
          <section className="inv-public-card inv-public-state inv-public-state--error" role="alert">
            <span className="inv-public-state-icon is-rose">
              <InvIcon name="alert" size={28} />
            </span>
            <h2>تعذّر تحميل صفحة التوقيع</h2>
            <p>{loadError}</p>
            <button
              type="button"
              className="inv-btn inv-btn--emerald"
              onClick={() => window.location.reload()}
            >
              <InvIcon name="refresh" size={16} />
              <span>إعادة المحاولة</span>
            </button>
          </section>
        ) : submittedResult || session?.status === 'used' ? (
          <section className="inv-public-card inv-public-state inv-public-state--success" role="status">
            <span className="inv-public-state-icon is-emerald">
              <InvIcon name="checkCircle" size={34} />
            </span>
            <h2>تم تأكيد الاستلام وحفظ التوقيع بنجاح</h2>
            <p className="inv-public-closed-pill">
              <InvIcon name="lock" size={15} />
              <span>تم إغلاق هذا الرابط تلقائياً</span>
            </p>
            <div className="inv-public-receipt-meta">
              {(submittedResult?.operationCode || (session?.status === 'used' && session.operationCode)) && (
                <div>
                  <span>رقم العملية:</span>{' '}
                  <strong className="inv-num">
                    {submittedResult?.operationCode ?? (session?.status === 'used' ? session.operationCode : '')}
                  </strong>
                </div>
              )}
              {(submittedResult?.mosqueName || (session?.status === 'used' && session.mosqueName)) && (
                <div>
                  <span>المسجد / الجهة:</span>{' '}
                  <strong>
                    {submittedResult?.mosqueName ?? (session?.status === 'used' ? session.mosqueName : '')}
                  </strong>
                </div>
              )}
              {(submittedResult?.signerName || (session?.status === 'used' && session.signerName)) && (
                <div>
                  <span>الموقّع:</span>{' '}
                  <strong>
                    {submittedResult?.signerName ?? (session?.status === 'used' ? session.signerName : '')}
                  </strong>
                </div>
              )}
              {(submittedResult?.signedAt || (session?.status === 'used' && session.signedAt)) && (
                <div>
                  <span>وقت التوقيع:</span>{' '}
                  <strong className="inv-num" dir="ltr">
                    {formatInvDateTime(
                      submittedResult?.signedAt ?? (session?.status === 'used' ? session.signedAt : null),
                    )}
                  </strong>
                </div>
              )}
            </div>
            <p className="inv-public-thanks">
              شكراً لتعاونكم معنا في خدمة بيوت الله. يمكنك إغلاق هذه الصفحة الآن.
            </p>
          </section>
        ) : !session || session.status !== 'valid' ? (
          <section className="inv-public-card inv-public-state inv-public-state--warn" role="alert">
            <span className="inv-public-state-icon is-amber">
              <InvIcon name={session?.status === 'expired' ? 'clock' : 'lock'} size={30} />
            </span>
            <h2>
              {session?.status === 'expired'
                ? 'انتهت صلاحية رابط التوقيع'
                : session?.status === 'revoked'
                  ? 'تم إبطال رابط التوقيع هذا'
                  : 'رابط التوقيع غير صالح'}
            </h2>
            <p>
              {session?.status === 'expired'
                ? 'انتهت المدة المحددة لاستخدام هذا الرابط المؤقت.'
                : session?.status === 'revoked'
                  ? 'تم إلغاء هذا الرابط أو استبداله برابط جديد من قِبل المستودع.'
                  : 'لم نتمكن من العثور على عملية تسليم مرتبطة بهذا الرابط.'}
            </p>
            <p className="inv-public-contact-note">
              يرجى التواصل مع <strong>أمين المستودع</strong> لتوليد رابط وباركود QR جديد.
            </p>
          </section>
        ) : (
          <form className="inv-public-form" onSubmit={handleSubmit} noValidate>
            {/* Operation Info Card */}
            <section className="inv-public-card" aria-label="بيانات عملية التسليم">
              <div className="inv-public-op-head">
                <div>
                  <span className="inv-public-eyebrow">محضر استلام إلكتروني</span>
                  <h2 className="inv-num">{session.operation.operationCode}</h2>
                </div>
                <span className="inv-ops-type-pill inv-ops-type-pill--supply">
                  {session.operation.dispenseScope === 'external' ? 'صرف خارجي' : 'صرف مستودع'}
                </span>
              </div>

              <div className="inv-public-info-grid">
                <div className="inv-public-info-item">
                  <span>المسجد / الجهة</span>
                  <strong>{session.operation.mosqueName || '—'}</strong>
                </div>
                {session.operation.district && (
                  <div className="inv-public-info-item">
                    <span>الحي</span>
                    <strong>{session.operation.district}</strong>
                  </div>
                )}
                <div className="inv-public-info-item">
                  <span>التاريخ</span>
                  <strong className="inv-num">{session.operation.operationDate || '—'}</strong>
                </div>
                {session.operation.imamName && (
                  <div className="inv-public-info-item">
                    <span>الإمام / المسؤول</span>
                    <strong>{session.operation.imamName}</strong>
                  </div>
                )}
              </div>

              {/* Received Items */}
              <div className="inv-public-items-block">
                <div className="inv-public-items-head">
                  <h3>البنود المستلمة</h3>
                  <span className="inv-receipt-check-pill is-done inv-num">
                    {formatInvNumber(session.operation.items.length)} بند
                  </span>
                </div>
                <ul className="inv-public-items-list">
                  {session.operation.items.map((item, idx) => (
                    <li key={item.id} className="inv-public-item-row">
                      <div className="inv-public-item-main">
                        <span className="inv-survey-q-num inv-num">{idx + 1}</span>
                        <div>
                          <div className="inv-public-item-name">{item.itemNameAr}</div>
                          {item.categoryNameAr && (
                            <div className="inv-public-item-cat">{item.categoryNameAr}</div>
                          )}
                        </div>
                      </div>
                      <div className="inv-public-item-qty">
                        <strong className="inv-num">{formatInvNumber(item.quantity)}</strong>
                        <span>{item.unit}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </section>

            {/* Step 1: Signer Info & Touch Signature Pad */}
            <section className="inv-public-card" aria-labelledby="inv-pub-sec1">
              <div className="inv-receipt-section-head">
                <div className={`inv-receipt-step-badge${hasSignerName && hasSignature ? ' is-done' : ''}`}>
                  1
                </div>
                <div className="inv-receipt-section-title">
                  <h3 id="inv-pub-sec1">تأكيد بيانات المستلم والتوقيع</h3>
                  <p>تأكد من اسمك ثم وقّع بإصبعك داخل الإطار المخصص</p>
                </div>
                <span
                  className={`inv-receipt-check-pill ${
                    hasSignerName && hasSignature ? 'is-done' : 'is-required'
                  }`}
                >
                  {hasSignerName && hasSignature ? 'جاهز ✓' : 'مطلوب'}
                </span>
              </div>

              <div className="inv-esign-signer-grid">
                <label className="inv-field">
                  <span>اسم الموقّع (إلزامي)</span>
                  <input
                    type="text"
                    value={signerName}
                    onChange={(e) => {
                      setSignerName(e.target.value)
                      if (submitError) setSubmitError('')
                    }}
                    placeholder="اكتب اسمك الكامل"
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
                height={200}
                onChange={(url) => {
                  setSignatureData(url)
                  if (submitError) setSubmitError('')
                }}
                label="التوقيع الإلكتروني باللمس"
              />
            </section>

            {/* Step 2: 9-Question Beneficiary Satisfaction Survey */}
            <section className="inv-public-card" aria-labelledby="inv-pub-sec2">
              <div className="inv-receipt-section-head">
                <div className={`inv-receipt-step-badge${allQuestionsAnswered ? ' is-done' : ''}`}>
                  2
                </div>
                <div className="inv-receipt-section-title">
                  <h3 id="inv-pub-sec2">استبيان قياس رضا المستفيد (9 أسئلة)</h3>
                  <p>رأيكم يسهم في تطوير خدمات الجمعية لبيوت الله</p>
                </div>
                <span
                  className={`inv-receipt-check-pill inv-num ${
                    allQuestionsAnswered ? 'is-done' : 'is-progress'
                  }`}
                >
                  {answeredCount} / {INV_SURVEY_QUESTION_COUNT}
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
                      aria-labelledby={`inv-pub-q-${q.key}`}
                    >
                      <div className="inv-survey-q-head" id={`inv-pub-q-${q.key}`}>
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

              {/* Optional News Channel & Comments */}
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
                    placeholder="اكتب مقترحك هنا…"
                    maxLength={2000}
                    disabled={submitting}
                  />
                </label>

                <label className="inv-field">
                  <span>رسالة لإدارة الجمعية (اختياري)</span>
                  <textarea
                    rows={2}
                    value={adminMessage}
                    onChange={(e) => setAdminMessage(e.target.value)}
                    placeholder="رسالة أو ملاحظة…"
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

            {/* Sticky Mobile-Friendly Submit Card */}
            <section className="inv-public-submit-card">
              {disabledReason && (
                <p className="inv-receipt-disabled-reason" role="status">
                  {disabledReason}
                </p>
              )}
              <button
                type="submit"
                className="inv-btn inv-btn--emerald inv-public-submit-btn"
                disabled={!canSubmit}
              >
                <InvIcon name="checkCircle" size={18} />
                <span>
                  {submitting
                    ? 'جارٍ إرسال التوقيع وتأكيد الاستلام…'
                    : 'تأكيد الاستلام وإرسال التوقيع ✓'}
                </span>
              </button>
            </section>
          </form>
        )}
      </main>
    </div>
  )
}
