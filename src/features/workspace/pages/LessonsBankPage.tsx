// Association-wide Lessons Learned Bank ("بنك الدروس المستفادة").
// Displays all lessons captured across projects grouped/filterable by discipline/custom category
// with instant search, direct addition, editing, soft-archive, and customizable category labels.
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import {
  getIssueDisciplineLabel,
  isBuiltinIssueDiscipline,
  type IssueDiscipline,
  type LessonLearnedRecord,
} from '../../../../shared/workspace'
import { ConfirmDeleteModal } from '../../../shared/components/ConfirmDeleteModal'
import { Icon } from '../../../shared/components/Icon'
import { LabelManagerModal } from '../../../shared/components/LabelManagerModal'
import { api, errorMessage } from '../../../shared/lib/api'
import { useCustomLabels } from '../../../shared/lib/customLabels'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { demoPushTrashItem, softDeleteEntity } from '../../../shared/lib/trashClient'
import {
  demoArchiveLesson,
  demoCreateLesson,
  demoListLessons,
  demoUpdateLesson,
} from '../data/demoWorkspaceStore'

function getLessonCategoryKey(lesson: LessonLearnedRecord): string {
  return lesson.categoryId || lesson.discipline
}

export function LessonsBankPage({ connected }: { connected: boolean }) {
  const [lessons, setLessons] = useState<LessonLearnedRecord[]>(() =>
    connected ? [] : demoListLessons(),
  )
  const [loading, setLoading] = useState(connected)
  const [reloadTick, setReloadTick] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const {
    labels: categories,
    saving: savingLabels,
    addLabel: addCategory,
    renameLabel: renameCategory,
    deleteLabel: deleteCategory,
    resetLabels: resetCategories,
  } = useCustomLabels('lessonCategories', connected)
  const [labelManagerOpen, setLabelManagerOpen] = useState(false)

  const [rawFilter, setRawFilter] = useState<string>('all')
  const categoryFilter =
    rawFilter === 'all' || categories.some((c) => c.id === rawFilter) ? rawFilter : 'all'
  const [search, setSearch] = useState('')

  // Add new lesson directly
  const [composerOpen, setComposerOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [rawCategory, setRawCategory] = useState<string>('plastering')
  const selectedCategory = categories.some((c) => c.id === rawCategory)
    ? rawCategory
    : (categories[0]?.id ?? 'general')
  const [mistakeSummary, setMistakeSummary] = useState('')
  const [preventionTip, setPreventionTip] = useState('')
  const [saving, setSaving] = useState(false)

  // Edit existing lesson
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editTitle, setEditTitle] = useState('')
  const [editCategory, setEditCategory] = useState<string>('general')
  const [editCategoryFallbackLabel, setEditCategoryFallbackLabel] = useState<string>('')
  const [editMistake, setEditMistake] = useState('')
  const [editPrevention, setEditPrevention] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<LessonLearnedRecord | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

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

  const categoryLabelMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c.label])),
    [categories],
  )

  function resolveLessonCategoryLabel(lesson: LessonLearnedRecord): string {
    const key = getLessonCategoryKey(lesson)
    return (
      categoryLabelMap.get(key) ??
      lesson.categoryLabel ??
      getIssueDisciplineLabel(lesson.discipline)
    )
  }

  const filteredLessons = useMemo(() => {
    const q = search.trim().toLowerCase()
    return lessons.filter((l) => {
      const catKey = getLessonCategoryKey(l)
      if (categoryFilter !== 'all' && catKey !== categoryFilter) return false
      if (!q) return true
      const catLabel =
        categoryLabelMap.get(catKey) ??
        l.categoryLabel ??
        getIssueDisciplineLabel(l.discipline)
      const hay = [
        l.title,
        l.mistakeSummary,
        l.preventionTip,
        l.sourceMosqueName,
        l.sourceProjectName,
        catLabel,
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [lessons, categoryFilter, search, categoryLabelMap])

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    if (!title.trim() || !mistakeSummary.trim() || !preventionTip.trim()) {
      setError('أكمل العنوان وملخص الخطأ وكيفية تفاديه مستقبلًا.')
      return
    }
    const catId = selectedCategory
    const catLabel = categoryLabelMap.get(catId) ?? getIssueDisciplineLabel('general')
    const dbDiscipline: IssueDiscipline = isBuiltinIssueDiscipline(catId) ? catId : 'general'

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
          discipline: dbDiscipline,
          categoryId: catId,
          categoryLabel: catLabel,
          title,
          mistakeSummary,
          preventionTip,
        })
      } else {
        await api('lessons', 'POST', {
          discipline: dbDiscipline,
          categoryId: catId,
          categoryLabel: catLabel,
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
      loadLessons()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  function startEdit(lesson: LessonLearnedRecord) {
    const key = getLessonCategoryKey(lesson)
    setEditingId(lesson.id)
    setEditTitle(lesson.title)
    setEditCategory(key)
    setEditCategoryFallbackLabel(resolveLessonCategoryLabel(lesson))
    setEditMistake(lesson.mistakeSummary)
    setEditPrevention(lesson.preventionTip)
  }

  async function handleSaveEdit(lessonId: string) {
    if (!editTitle.trim() || !editMistake.trim() || !editPrevention.trim()) {
      setError('أكمل الحقول المطلوبة قبل الحفظ.')
      return
    }
    const catId = editCategory
    const catLabel = categoryLabelMap.get(catId) ?? (editCategoryFallbackLabel || getIssueDisciplineLabel('general'))
    const dbDiscipline: IssueDiscipline = isBuiltinIssueDiscipline(catId) ? catId : 'general'

    setSaving(true)
    setError('')
    try {
      if (!connected) {
        demoUpdateLesson(lessonId, {
          discipline: dbDiscipline,
          categoryId: catId,
          categoryLabel: catLabel,
          title: editTitle,
          mistakeSummary: editMistake,
          preventionTip: editPrevention,
        })
      } else {
        await api(`lessons/${encodeURIComponent(lessonId)}`, 'PATCH', {
          discipline: dbDiscipline,
          categoryId: catId,
          categoryLabel: catLabel,
          title: editTitle,
          mistakeSummary: editMistake,
          preventionTip: editPrevention,
        })
      }
      setEditingId(null)
      setNotice('تم تحديث الدرس المستفاد.')
      loadLessons()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    setDeleteError('')
    setError('')
    try {
      if (!connected) {
        demoArchiveLesson(deleteTarget.id)
        demoPushTrashItem({
          entityType: 'lesson',
          entityId: deleteTarget.id,
          title: deleteTarget.title,
          subtitle: resolveLessonCategoryLabel(deleteTarget),
          projectId: deleteTarget.sourceProjectId,
          projectName: deleteTarget.sourceMosqueName || deleteTarget.sourceProjectName,
          snapshot: deleteTarget,
        })
      } else {
        await softDeleteEntity('lesson', deleteTarget.id)
      }
      setDeleteTarget(null)
      setNotice('تم نقل الدرس إلى سلة المحذوفات.')
      loadLessons()
    } catch (err) {
      setDeleteError(errorMessage(err))
    } finally {
      setDeleting(false)
    }
  }

  const editCategoryOptions = useMemo(() => {
    if (!editingId || categories.some((c) => c.id === editCategory)) return categories
    return [
      ...categories,
      { id: editCategory, label: editCategoryFallbackLabel || editCategory },
    ]
  }, [categories, editingId, editCategory, editCategoryFallbackLabel])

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
            className={`ws-tag-pill${categoryFilter === 'all' ? ' is-active' : ''}`}
            onClick={() => setRawFilter('all')}
          >
            الكل ({formatNumber(lessons.length)})
          </button>
          {categories.map((cat) => {
            const cnt = lessons.filter((l) => getLessonCategoryKey(l) === cat.id).length
            return (
              <button
                key={cat.id}
                type="button"
                className={`ws-tag-pill${categoryFilter === cat.id ? ' is-active' : ''}`}
                onClick={() => setRawFilter(cat.id)}
              >
                {cat.label} {cnt > 0 ? `(${formatNumber(cnt)})` : ''}
              </button>
            )
          })}
          <button
            type="button"
            className="lm-trigger-btn"
            onClick={() => setLabelManagerOpen(true)}
          >
            ✏️ إدارة التسميات
          </button>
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
        <form className="ws-composer-card" onSubmit={(e) => void handleCreate(e)}>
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
                value={selectedCategory}
                onChange={(e) => setRawCategory(e.target.value)}
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.label}</option>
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
                    <span className="ws-cat-badge">{resolveLessonCategoryLabel(lesson)}</span>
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

                  {!isEditing && (
                    <div className="ws-note-icon-actions">
                      {lesson.canEdit && (
                        <button
                          type="button"
                          className="ws-icon-btn"
                          onClick={() => startEdit(lesson)}
                          aria-label="تعديل الدرس"
                          title="تعديل"
                        >
                          <Icon name="pen" />
                        </button>
                      )}
                      <button
                        type="button"
                        className="ws-icon-btn ws-icon-btn--danger"
                        onClick={() => {
                          setDeleteError('')
                          setDeleteTarget(lesson)
                        }}
                        aria-label={`حذف الدرس ${lesson.title}`}
                        title="حذف الدرس"
                      >
                        🗑️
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
                      value={editCategory}
                      onChange={(e) => setEditCategory(e.target.value)}
                    >
                      {editCategoryOptions.map((c) => (
                        <option key={c.id} value={c.id}>{c.label}</option>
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

      <LabelManagerModal
        open={labelManagerOpen}
        title="إدارة تصنيفات بنك الدروس المستفادة"
        protectedNote='يبقى تبويب "الكل" محميًا كفلتر عرض عام، وتُستخدم التصنيفات المحدّثة مباشرة عند إضافة درس جديد.'
        items={categories}
        saving={savingLabels}
        onClose={() => setLabelManagerOpen(false)}
        onAdd={addCategory}
        onRename={renameCategory}
        onDelete={deleteCategory}
        onReset={resetCategories}
      />

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        itemName={deleteTarget?.title ?? ''}
        itemContext={deleteTarget ? resolveLessonCategoryLabel(deleteTarget) : ''}
        requireCheckbox={true}
        busy={deleting}
        error={deleteError}
        onConfirm={() => handleConfirmDelete()}
        onCancel={() => {
          if (!deleting) setDeleteTarget(null)
        }}
      />
    </div>
  )
}
