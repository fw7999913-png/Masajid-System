// Association-wide Lessons Learned Bank ("بنك الدروس المستفادة").
// Displays all lessons captured across projects grouped/filterable by discipline with instant search,
// direct addition, editing, and soft-archive (zero hard DELETE).
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import {
  getIssueDisciplineLabel,
  ISSUE_DISCIPLINES,
  type IssueDiscipline,
  type LessonLearnedRecord,
} from '../../../../shared/workspace'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import {
  demoArchiveLesson,
  demoCreateLesson,
  demoListLessons,
  demoUpdateLesson,
} from '../data/demoWorkspaceStore'

export function LessonsBankPage({ connected }: { connected: boolean }) {
  const [lessons, setLessons] = useState<LessonLearnedRecord[]>(() =>
    connected ? [] : demoListLessons(),
  )
  const [loading, setLoading] = useState(connected)
  const [reloadTick, setReloadTick] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [disciplineFilter, setDisciplineFilter] = useState<'all' | IssueDiscipline>('all')
  const [search, setSearch] = useState('')

  // Add new lesson directly
  const [composerOpen, setComposerOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [discipline, setDiscipline] = useState<IssueDiscipline>('plastering')
  const [mistakeSummary, setMistakeSummary] = useState('')
  const [preventionTip, setPreventionTip] = useState('')
  const [saving, setSaving] = useState(false)

  // Edit existing lesson
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editDiscipline, setEditDiscipline] = useState<IssueDiscipline>('general')
  const [editMistake, setEditMistake] = useState('')
  const [editPrevention, setEditPrevention] = useState('')

  useEffect(() => {
    document.title = 'بنك الدروس المستفادة | بوابة الجمعية — نظام مساجد'
  }, [])

  function loadLessons() {
    if (!connected) {
      setLessons(demoListLessons())
      return
    }
    setReloadTick((t) => t + 1)
  }

  useEffect(() => {
    if (!connected) return
    const controller = new AbortController()
    api<LessonLearnedRecord[]>('lessons', 'GET', undefined, controller.signal)
      .then((list) => {
        if (controller.signal.aborted) return
        setLessons(list)
        setError('')
        setLoading(false)
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setError(errorMessage(err))
        setLoading(false)
      })
    return () => controller.abort()
  }, [connected, reloadTick])

  const filteredLessons = useMemo(() => {
    const q = search.trim().toLowerCase()
    return lessons.filter((l) => {
      if (disciplineFilter !== 'all' && l.discipline !== disciplineFilter) return false
      if (!q) return true
      const hay = [
        l.title,
        l.mistakeSummary,
        l.preventionTip,
        l.sourceMosqueName,
        l.sourceProjectName,
        getIssueDisciplineLabel(l.discipline),
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [lessons, disciplineFilter, search])

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    if (!title.trim() || !mistakeSummary.trim() || !preventionTip.trim()) {
      setError('أكمل العنوان وملخص الخطأ وكيفية تفاديه مستقبلًا.')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      if (!connected) {
        demoCreateLesson({
          sourceProjectId: null,
          sourceProjectName: '',
          sourceMosqueName: '',
          sourceIssueId: null,
          discipline,
          title,
          mistakeSummary,
          preventionTip,
        })
      } else {
        await api('lessons', 'POST', {
          discipline,
          title,
          mistakeSummary,
          preventionTip,
        })
      }
      setTitle('')
      setMistakeSummary('')
      setPreventionTip('')
      setComposerOpen(false)
      setNotice('تمت إضافة الدرس إلى بنك الدروس المستفادة.')
      await loadLessons()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  function startEdit(lesson: LessonLearnedRecord) {
    setEditingId(lesson.id)
    setEditTitle(lesson.title)
    setEditDiscipline(lesson.discipline)
    setEditMistake(lesson.mistakeSummary)
    setEditPrevention(lesson.preventionTip)
  }

  async function handleSaveEdit(lessonId: string) {
    if (!editTitle.trim() || !editMistake.trim() || !editPrevention.trim()) {
      setError('أكمل الحقول المطلوبة قبل الحفظ.')
      return
    }
    setSaving(true)
    setError('')
    try {
      if (!connected) {
        demoUpdateLesson(lessonId, {
          discipline: editDiscipline,
          title: editTitle,
          mistakeSummary: editMistake,
          preventionTip: editPrevention,
        })
      } else {
        await api(`lessons/${encodeURIComponent(lessonId)}`, 'PATCH', {
          discipline: editDiscipline,
          title: editTitle,
          mistakeSummary: editMistake,
          preventionTip: editPrevention,
        })
      }
      setEditingId(null)
      setNotice('تم تحديث الدرس المستفاد.')
      await loadLessons()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  async function handleArchive(lesson: LessonLearnedRecord) {
    if (typeof window !== 'undefined' && !window.confirm(`هل تريد أرشفة الدرس "${lesson.title}"؟`)) return
    setError('')
    try {
      if (!connected) {
        demoArchiveLesson(lesson.id)
      } else {
        await api(`lessons/${encodeURIComponent(lesson.id)}/archive`, 'POST', {})
      }
      setNotice('تمت أرشفة الدرس.')
      await loadLessons()
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  return (
    <div className="ws-page">
      <header className="ws-header-card">
        <div className="ws-header-main">
          <div>
            <nav className="ws-crumb" aria-label="مسار التنقل">
              <Link to="/">بوابة الجمعية</Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">بنك الدروس المستفادة</span>
            </nav>
            <h1>📌 بنك الدروس المستفادة</h1>
            <p className="ws-subtitle">
              مرجع مشترك للمشرفين قبل بدء أي مرحلة جديدة لتفادي تكرار الأخطاء الميدانية عبر مشاريع الجمعية
            </p>
          </div>

          <button
            type="button"
            className="ws-primary-btn"
            onClick={() => {
              setComposerOpen((o) => !o)
              setError('')
            }}
          >
            <Icon name={composerOpen ? 'close' : 'plus'} />
            <span>{composerOpen ? 'إغلاق' : 'إضافة درس'}</span>
          </button>
        </div>

        <div className="ws-toolbar">
          <label className="ws-search-box">
            <Icon name="search" />
            <input
              type="search"
              placeholder="ابحث بالبند أو الخطأ أو المسجد…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <span className="ws-count-pill">{formatNumber(filteredLessons.length)} درس</span>
        </div>

        <div className="ws-tag-bar" role="group" aria-label="تصفية حسب البند والتخصص">
          <button
            type="button"
            className={`ws-tag-pill${disciplineFilter === 'all' ? ' is-active' : ''}`}
            onClick={() => setDisciplineFilter('all')}
          >
            الكل ({formatNumber(lessons.length)})
          </button>
          {ISSUE_DISCIPLINES.map((d) => {
            const cnt = lessons.filter((l) => l.discipline === d.code).length
            return (
              <button
                key={d.code}
                type="button"
                className={`ws-tag-pill${disciplineFilter === d.code ? ' is-active' : ''}`}
                onClick={() => setDisciplineFilter(d.code)}
              >
                {d.label} {cnt > 0 ? `(${formatNumber(cnt)})` : ''}
              </button>
            )
          })}
        </div>
      </header>

      {error && (
        <div className="ws-alert ws-alert--error" role="alert">
          <span>{error}</span>
          <button type="button" className="ws-alert-close" onClick={() => setError('')} aria-label="إغلاق">×</button>
        </div>
      )}
      {notice && (
        <div className="ws-alert ws-alert--ok" role="status">
          <span>{notice}</span>
          <button type="button" className="ws-alert-close" onClick={() => setNotice('')} aria-label="إغلاق">×</button>
        </div>
      )}

      {composerOpen && (
        <form className="ws-composer-card" onSubmit={handleCreate}>
          <div className="ws-field-grid">
            <div className="ws-field">
              <label htmlFor="bank-title">عنوان الدرس المستفاد</label>
              <input
                id="bank-title"
                type="text"
                maxLength={240}
                required
                placeholder="مثال: اختبار غمر العزل 48 ساعة قبل البلاط"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="ws-field">
              <label htmlFor="bank-disc">البند / التخصص</label>
              <select
                id="bank-disc"
                value={discipline}
                onChange={(e) => setDiscipline(e.target.value as IssueDiscipline)}
              >
                {ISSUE_DISCIPLINES.map((d) => (
                  <option key={d.code} value={d.code}>{d.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="ws-field">
            <label htmlFor="bank-mistake">وصف الخطأ المتكرر</label>
            <textarea
              id="bank-mistake"
              rows={2}
              maxLength={5000}
              required
              placeholder="ما المشكلة التي حدثت في الموقع؟"
              value={mistakeSummary}
              onChange={(e) => setMistakeSummary(e.target.value)}
            />
          </div>

          <div className="ws-field">
            <label htmlFor="bank-tip">كيف نتفاداه مستقبلًا؟</label>
            <textarea
              id="bank-tip"
              rows={3}
              maxLength={5000}
              required
              placeholder="الإجراء الوقائي الواضح قبل بدء المرحلة…"
              value={preventionTip}
              onChange={(e) => setPreventionTip(e.target.value)}
            />
          </div>

          <div className="ws-form-actions">
            <button type="submit" className="ws-primary-btn" disabled={saving}>
              {saving ? 'جارٍ الحفظ…' : 'حفظ الدرس'}
            </button>
            <button type="button" className="ws-ghost-btn" onClick={() => setComposerOpen(false)}>
              إلغاء
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="ws-empty" role="status">جارٍ تحميل بنك الدروس المستفادة…</p>
      ) : filteredLessons.length === 0 ? (
        <div className="ws-empty-card">
          <p className="ws-empty-title">
            {lessons.length === 0
              ? 'لا توجد دروس مستفادة مسجلة بعد.'
              : 'لا توجد دروس مطابقة للبحث أو التخصص المحدد.'}
          </p>
        </div>
      ) : (
        <div className="ws-cards-list">
          {filteredLessons.map((lesson) => {
            const isEditing = editingId === lesson.id
            return (
              <article key={lesson.id} className="ws-lesson-card">
                <div className="ws-doc-head">
                  <div className="ws-doc-badges">
                    <span className="ws-cat-badge">{getIssueDisciplineLabel(lesson.discipline)}</span>
                    {lesson.sourceMosqueName && (
                      lesson.sourceProjectId ? (
                        <Link
                          className="ws-source-project-link"
                          to={`/projects/${encodeURIComponent(lesson.sourceProjectId)}/issues`}
                        >
                          {lesson.sourceMosqueName}
                        </Link>
                      ) : (
                        <span className="ws-type-badge">{lesson.sourceMosqueName}</span>
                      )
                    )}
                  </div>

                  {lesson.canEdit && !isEditing && (
                    <div className="ws-note-icon-actions">
                      <button
                        type="button"
                        className="ws-icon-btn"
                        onClick={() => startEdit(lesson)}
                        aria-label="تعديل الدرس"
                        title="تعديل"
                      >
                        <Icon name="pen" />
                      </button>
                      <button
                        type="button"
                        className="ws-icon-btn ws-icon-btn--danger"
                        onClick={() => void handleArchive(lesson)}
                        aria-label="أرشفة الدرس"
                        title="أرشفة"
                      >
                        <Icon name="archive" />
                      </button>
                    </div>
                  )}
                </div>

                {isEditing ? (
                  <div className="ws-inline-edit">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      placeholder="عنوان الدرس"
                    />
                    <select
                      value={editDiscipline}
                      onChange={(e) => setEditDiscipline(e.target.value as IssueDiscipline)}
                    >
                      {ISSUE_DISCIPLINES.map((d) => (
                        <option key={d.code} value={d.code}>{d.label}</option>
                      ))}
                    </select>
                    <textarea
                      rows={2}
                      value={editMistake}
                      onChange={(e) => setEditMistake(e.target.value)}
                      placeholder="ملخص الخطأ"
                    />
                    <textarea
                      rows={3}
                      value={editPrevention}
                      onChange={(e) => setEditPrevention(e.target.value)}
                      placeholder="كيف نتفاداه مستقبلًا"
                    />
                    <div className="ws-form-actions">
                      <button
                        type="button"
                        className="ws-primary-btn"
                        disabled={saving}
                        onClick={() => void handleSaveEdit(lesson.id)}
                      >
                        حفظ التعديل
                      </button>
                      <button type="button" className="ws-ghost-btn" onClick={() => setEditingId(null)}>
                        إلغاء
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <h2 className="ws-doc-title">{lesson.title}</h2>
                    <div className="ws-lesson-blocks">
                      <div className="ws-lesson-block ws-lesson-block--mistake">
                        <strong>الخطأ المسجّل</strong>
                        <p>{lesson.mistakeSummary}</p>
                      </div>
                      <div className="ws-lesson-block ws-lesson-block--tip">
                        <strong>كيف نتفاداه مستقبلًا</strong>
                        <p>{lesson.preventionTip}</p>
                      </div>
                    </div>
                  </>
                )}

                <footer className="ws-note-footer">
                  <span className="ws-meta-line">
                    بواسطة {lesson.createdByName} · {formatSaudiDateTime(lesson.updatedAt)}
                  </span>
                </footer>
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
