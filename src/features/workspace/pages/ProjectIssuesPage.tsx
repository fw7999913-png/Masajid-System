// Project Issues & Lessons Learned ("الأخطاء والدروس المستفادة").
// Automatically pulls contractorDefects from MASAJID_DAILY_V2 daily visits with visit date & photos,
// allows adding manual issues with photo + discipline, tracks status (open <-> resolved) with resolution notes,
// and lets supervisors save any issue directly to the Association Lessons Learned Bank.
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link } from 'react-router'
import type { Project } from '../../projects/domain/project'
import {
  getIssueDisciplineLabel,
  ISSUE_DISCIPLINES,
  type IssueDiscipline,
  type IssueStatus,
  type LessonLearnedRecord,
  type ProjectIssueRecord,
} from '../../../../shared/workspace'
import { compressFormImage } from '../../forms/lib/compressImage'
import { BurstCameraModal } from '../../../shared/components/BurstCameraModal'
import { ConfirmDeleteModal } from '../../../shared/components/ConfirmDeleteModal'
import { Icon } from '../../../shared/components/Icon'
import { api, errorMessage, uploadBinaryEndpoint } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { demoPushTrashItem, softDeleteEntity } from '../../../shared/lib/trashClient'
import {
  demoArchiveIssue,
  demoCreateIssue,
  demoCreateLesson,
  demoListIssues,
  demoUpdateIssue,
} from '../data/demoWorkspaceStore'

export function ProjectIssuesPage({
  project,
  connected,
}: {
  project: Project
  connected: boolean
}) {
  const canEdit = !connected || project.assigned !== false
  const [issues, setIssues] = useState<ProjectIssueRecord[]>(() =>
    connected ? [] : demoListIssues(project.id),
  )
  const [loading, setLoading] = useState(connected)
  const [reloadTick, setReloadTick] = useState(0)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [statusFilter, setStatusFilter] = useState<'all' | IssueStatus>('all')
  const [disciplineFilter, setDisciplineFilter] = useState<'all' | IssueDiscipline>('all')
  const [search, setSearch] = useState('')

  // Manual issue form
  const [composerOpen, setComposerOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [discipline, setDiscipline] = useState<IssueDiscipline>('plastering')
  const [photoFile, setPhotoFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)

  // Resolution note drafts per issue id
  const [resolutionDrafts, setResolutionDrafts] = useState<Record<string, string>>({})
  const [busyIssueId, setBusyIssueId] = useState<string | null>(null)

  // Save as Lesson Learned modal
  const [lessonModalIssue, setLessonModalIssue] = useState<ProjectIssueRecord | null>(null)
  const [lessonTitle, setLessonTitle] = useState('')
  const [lessonDiscipline, setLessonDiscipline] = useState<IssueDiscipline>('general')
  const [lessonMistake, setLessonMistake] = useState('')
  const [lessonPrevention, setLessonPrevention] = useState('')
  const [savingLesson, setSavingLesson] = useState(false)

  const [lightbox, setLightbox] = useState<{ url: string; label: string } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ProjectIssueRecord | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  const cameraRef = useRef<HTMLInputElement>(null)
  const galleryRef = useRef<HTMLInputElement>(null)

  const mosqueTitle = project.mosqueName.trim() || project.name

  useEffect(() => {
    document.title = `الأخطاء والدروس المستفادة — ${mosqueTitle} | نظام مساجد`
  }, [mosqueTitle])

  function loadIssues() {
    if (!connected) {
      setIssues(demoListIssues(project.id))
      return
    }
    setReloadTick((t) => t + 1)
  }

  useEffect(() => {
    if (!connected) return
    const controller = new AbortController()
    api<ProjectIssueRecord[]>(
      `projects/${encodeURIComponent(project.id)}/issues`,
      'GET',
      undefined,
      controller.signal,
    )
      .then((list) => {
        if (controller.signal.aborted) return
        setIssues(list)
        setError('')
        setLoading(false)
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        setError(errorMessage(err))
        setLoading(false)
      })
    return () => controller.abort()
  }, [project.id, connected, reloadTick])

  const openCount = useMemo(() => issues.filter((i) => i.status === 'open').length, [issues])
  const resolvedCount = useMemo(() => issues.filter((i) => i.status === 'resolved').length, [issues])

  const filteredIssues = useMemo(() => {
    const q = search.trim().toLowerCase()
    return issues.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false
      if (disciplineFilter !== 'all' && item.discipline !== disciplineFilter) return false
      if (!q) return true
      const hay = [
        item.title,
        item.description,
        item.resolutionNotes,
        getIssueDisciplineLabel(item.discipline),
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [issues, statusFilter, disciplineFilter, search])

  const [burstCameraOpen, setBurstCameraOpen] = useState(false)

  async function handlePickPhoto(e: ChangeEvent<HTMLInputElement>) {
    setError('')
    const raw = e.target.files?.[0]
    e.target.value = ''
    if (!raw) return
    const compressed = await compressFormImage(raw)
    setPhotoFile(compressed)
  }

  async function handleBurstPhotos(files: File[]) {
    if (files.length === 0) return
    setError('')
    const latest = files[files.length - 1]!
    const compressed = await compressFormImage(latest)
    setPhotoFile(compressed)
    if (files.length > 1) {
      setNotice('تم اعتماد آخر لقطة مرفقة للخطأ المسجّل.')
    }
  }

  async function handleCreateIssue(e: FormEvent) {
    e.preventDefault()
    if (!title.trim()) {
      setError('أدخل عنوان الخطأ أو الملاحظة.')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    try {
      if (!connected) {
        const photoUrl = photoFile ? URL.createObjectURL(photoFile) : undefined
        demoCreateIssue(project.id, {
          title,
          description,
          discipline,
          photoUrl,
          photoName: photoFile?.name,
        })
      } else {
        const created = await api<ProjectIssueRecord>(
          `projects/${encodeURIComponent(project.id)}/issues`,
          'POST',
          { title, description, discipline },
        )
        if (photoFile) {
          await uploadBinaryEndpoint(
            `projects/${encodeURIComponent(project.id)}/issues/${encodeURIComponent(created.id)}/photo`,
            photoFile,
            {
              'Content-Type': photoFile.type || 'image/jpeg',
              'X-Filename': encodeURIComponent(photoFile.name),
            },
          )
        }
      }
      setTitle('')
      setDescription('')
      setDiscipline('plastering')
      setPhotoFile(null)
      setComposerOpen(false)
      setNotice('تم تسجيل الخطأ بنجاح.')
      await loadIssues()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  async function handleToggleStatus(item: ProjectIssueRecord) {
    const nextStatus: IssueStatus = item.status === 'open' ? 'resolved' : 'open'
    const resNotes = resolutionDrafts[item.id] ?? item.resolutionNotes
    setBusyIssueId(item.id)
    setError('')
    try {
      if (!connected) {
        demoUpdateIssue(item.id, { status: nextStatus, resolutionNotes: resNotes })
      } else {
        await api(
          `projects/${encodeURIComponent(project.id)}/issues/${encodeURIComponent(item.id)}`,
          'PATCH',
          { status: nextStatus, resolutionNotes: resNotes },
        )
      }
      setNotice(nextStatus === 'resolved' ? 'تم تحديث الحالة إلى «تمت المعالجة ✓».' : 'تمت إعادة فتح الخطأ للمتابعة.')
      await loadIssues()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusyIssueId(null)
    }
  }

  async function handleSaveResolutionNote(item: ProjectIssueRecord) {
    const resNotes = resolutionDrafts[item.id] ?? item.resolutionNotes
    setBusyIssueId(item.id)
    setError('')
    try {
      if (!connected) {
        demoUpdateIssue(item.id, { resolutionNotes: resNotes })
      } else {
        await api(
          `projects/${encodeURIComponent(project.id)}/issues/${encodeURIComponent(item.id)}`,
          'PATCH',
          { resolutionNotes: resNotes },
        )
      }
      setNotice('تم حفظ ملاحظة المعالجة.')
      await loadIssues()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusyIssueId(null)
    }
  }

  async function handleChangeDiscipline(item: ProjectIssueRecord, nextDiscipline: IssueDiscipline) {
    setBusyIssueId(item.id)
    setError('')
    try {
      if (!connected) {
        demoUpdateIssue(item.id, { discipline: nextDiscipline })
      } else {
        await api(
          `projects/${encodeURIComponent(project.id)}/issues/${encodeURIComponent(item.id)}`,
          'PATCH',
          { discipline: nextDiscipline },
        )
      }
      await loadIssues()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusyIssueId(null)
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    setDeleteError('')
    setError('')
    try {
      if (!connected) {
        demoArchiveIssue(deleteTarget.id)
        demoPushTrashItem({
          entityType: 'issue',
          entityId: deleteTarget.id,
          title: deleteTarget.title,
          subtitle: getIssueDisciplineLabel(deleteTarget.discipline),
          projectId: project.id,
          projectName: mosqueTitle,
          snapshot: deleteTarget,
        })
      } else {
        await softDeleteEntity('issue', deleteTarget.id)
      }
      setDeleteTarget(null)
      setNotice('تم نقل السجل إلى سلة المحذوفات.')
      loadIssues()
    } catch (err) {
      setDeleteError(errorMessage(err))
    } finally {
      setDeleting(false)
    }
  }

  function openLessonModal(item: ProjectIssueRecord) {
    setLessonModalIssue(item)
    setLessonTitle(item.title)
    setLessonDiscipline(item.discipline)
    setLessonMistake(item.description || item.title)
    setLessonPrevention('')
    setError('')
  }

  async function handleSaveLesson(e: FormEvent) {
    e.preventDefault()
    if (!lessonModalIssue) return
    if (!lessonTitle.trim() || !lessonPrevention.trim()) {
      setError('أدخل عنوان الدرس وكيف نتفاداه مستقبلًا.')
      return
    }
    setSavingLesson(true)
    setError('')
    try {
      if (!connected) {
        demoCreateLesson({
          sourceProjectId: project.id,
          sourceProjectName: project.name,
          sourceMosqueName: mosqueTitle,
          sourceIssueId: lessonModalIssue.id,
          discipline: lessonDiscipline,
          title: lessonTitle,
          mistakeSummary: lessonMistake || lessonTitle,
          preventionTip: lessonPrevention,
        })
      } else {
        await api<LessonLearnedRecord>('lessons', 'POST', {
          sourceProjectId: project.id,
          sourceIssueId: lessonModalIssue.id,
          discipline: lessonDiscipline,
          title: lessonTitle,
          mistakeSummary: lessonMistake || lessonTitle,
          preventionTip: lessonPrevention,
        })
      }
      setLessonModalIssue(null)
      setNotice('تم حفظ الدرس مباشرة في «بنك الدروس المستفادة» للجمعية.')
      await loadIssues()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSavingLesson(false)
    }
  }

  return (
    <div className="ws-page">
      <header className="ws-header-card">
        <div className="ws-header-main">
          <div>
            <nav className="ws-crumb" aria-label="مسار التنقل">
              <Link to="/">المشاريع</Link>
              <span aria-hidden="true">/</span>
              <Link to={`/projects/${encodeURIComponent(project.id)}`}>{mosqueTitle}</Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">الأخطاء والدروس المستفادة</span>
            </nav>
            <h1>⚠️ الأخطاء والدروس المستفادة</h1>
            <p className="ws-subtitle">
              يعرض تلقائيًا عيوب المقاول من المتابعة اليومية + الأخطاء المضافة يدويًا مع تحويلها لبنك الدروس
            </p>
          </div>

          <div className="ws-header-actions">
            <Link className="ws-secondary-btn" to="/lessons">
              📌 بنك الدروس للجمعية
            </Link>
            {canEdit && (
              <button
                type="button"
                className="ws-primary-btn"
                onClick={() => {
                  setComposerOpen((o) => !o)
                  setError('')
                }}
              >
                <Icon name={composerOpen ? 'close' : 'plus'} />
                <span>{composerOpen ? 'إغلاق' : 'تسجيل خطأ'}</span>
              </button>
            )}
          </div>
        </div>

        <div className="ws-toolbar">
          <div className="ws-status-tabs" role="group" aria-label="تصفية حسب الحالة">
            <button
              type="button"
              className={`ws-tag-pill${statusFilter === 'all' ? ' is-active' : ''}`}
              onClick={() => setStatusFilter('all')}
            >
              الكل ({formatNumber(issues.length)})
            </button>
            <button
              type="button"
              className={`ws-tag-pill ws-tag-pill--warn${statusFilter === 'open' ? ' is-active' : ''}`}
              onClick={() => setStatusFilter('open')}
            >
              مفتوح ({formatNumber(openCount)})
            </button>
            <button
              type="button"
              className={`ws-tag-pill${statusFilter === 'resolved' ? ' is-active' : ''}`}
              onClick={() => setStatusFilter('resolved')}
            >
              تمت المعالجة ✓ ({formatNumber(resolvedCount)})
            </button>
          </div>

          <label className="ws-search-box">
            <Icon name="search" />
            <input
              type="search"
              placeholder="ابحث في الأخطاء…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
        </div>

        <div className="ws-tag-bar" role="group" aria-label="تصفية حسب التخصص">
          <button
            type="button"
            className={`ws-tag-pill${disciplineFilter === 'all' ? ' is-active' : ''}`}
            onClick={() => setDisciplineFilter('all')}
          >
            كل التخصصات
          </button>
          {ISSUE_DISCIPLINES.map((d) => (
            <button
              key={d.code}
              type="button"
              className={`ws-tag-pill${disciplineFilter === d.code ? ' is-active' : ''}`}
              onClick={() => setDisciplineFilter(d.code)}
            >
              {d.label}
            </button>
          ))}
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

      {composerOpen && canEdit && (
        <form className="ws-composer-card" onSubmit={handleCreateIssue}>
          <div className="ws-field-grid">
            <div className="ws-field">
              <label htmlFor="iss-title">وصف مختصر للخطأ</label>
              <input
                id="iss-title"
                type="text"
                maxLength={240}
                required
                placeholder="مثال: تطبيل لياسة الجدار الغربي"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>

            <div className="ws-field">
              <label htmlFor="iss-disc">البند / التخصص</label>
              <select
                id="iss-disc"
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
            <label htmlFor="iss-desc">التفاصيل والموقع (اختياري)</label>
            <textarea
              id="iss-desc"
              rows={3}
              maxLength={10000}
              placeholder="تفاصيل العيب أو التوجيه المطلوب من المقاول…"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          {/* Camera strictly WITHOUT multiple */}
          <div className="ws-media-actions">
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              style={{ display: 'none' }}
              aria-hidden="true"
              tabIndex={-1}
              onChange={(e) => void handlePickPhoto(e)}
            />
            <input
              ref={galleryRef}
              type="file"
              accept="image/*"
              className="hidden"
              style={{ display: 'none' }}
              aria-hidden="true"
              tabIndex={-1}
              onChange={(e) => void handlePickPhoto(e)}
            />
            <button type="button" className="ws-media-btn" onClick={() => setBurstCameraOpen(true)}>
              📷 تصوير العيب
            </button>
            <button type="button" className="ws-media-btn" onClick={() => galleryRef.current?.click()}>
              🖼️ الاستوديو
            </button>
            {photoFile && (
              <span className="ws-selected-inline">
                {photoFile.name}
                <button type="button" className="ws-chip-remove" onClick={() => setPhotoFile(null)} aria-label="إزالة الصورة">
                  ×
                </button>
              </span>
            )}
          </div>

          <div className="ws-form-actions">
            <button type="submit" className="ws-primary-btn" disabled={saving}>
              {saving ? 'جارٍ الحفظ…' : 'حفظ الخطأ'}
            </button>
            <button type="button" className="ws-ghost-btn" onClick={() => setComposerOpen(false)}>
              إلغاء
            </button>
          </div>
        </form>
      )}

      {loading ? (
        <p className="ws-empty" role="status">جارٍ قراءة الأخطاء وعيوب المقاول…</p>
      ) : filteredIssues.length === 0 ? (
        <div className="ws-empty-card">
          <p className="ws-empty-title">
            {issues.length === 0
              ? 'لا توجد أخطاء أو عيوب مقاول مسجلة لهذا المشروع حاليًا.'
              : 'لا توجد نتائج مطابقة للفلترة الحالية.'}
          </p>
        </div>
      ) : (
        <div className="ws-cards-list">
          {filteredIssues.map((item) => {
            const isOpen = item.status === 'open'
            const resValue = resolutionDrafts[item.id] ?? item.resolutionNotes
            const isBusy = busyIssueId === item.id

            return (
              <article key={item.id} className={`ws-issue-card ${isOpen ? 'is-open' : 'is-resolved'}`}>
                <div className="ws-issue-head">
                  <div className="ws-doc-badges">
                    <span className={`ws-status-badge ${isOpen ? 'is-open' : 'is-resolved'}`}>
                      {isOpen ? 'مفتوح' : 'تمت المعالجة ✓'}
                    </span>
                    <span className="ws-cat-badge">{getIssueDisciplineLabel(item.discipline)}</span>
                    {item.sourceType === 'daily_visit' && (
                      <span className="ws-visit-source-badge">
                        من المتابعة اليومية · {formatSaudiDateTime(item.sourceVisitOccurredAt ?? item.createdAt)}
                      </span>
                    )}
                  </div>

                  {item.sourceType === 'manual' && (
                    <button
                      type="button"
                      className="ws-icon-btn ws-icon-btn--danger"
                      onClick={() => {
                        setDeleteError('')
                        setDeleteTarget(item)
                      }}
                      aria-label={`حذف الخطأ ${item.title}`}
                      title="حذف السجل"
                    >
                      🗑️
                    </button>
                  )}
                </div>

                <h2 className="ws-doc-title">{item.title}</h2>
                {item.description && item.description !== item.title && (
                  <p className="ws-note-body">{item.description}</p>
                )}

                {item.photos.length > 0 && (
                  <div className="ws-thumb-grid">
                    {item.photos.map((photo) => (
                      <div key={photo.id} className="ws-thumb-item">
                        <button
                          type="button"
                          className="ws-thumb-btn"
                          onClick={() =>
                            setLightbox({ url: photo.url, label: photo.caption || item.title })
                          }
                          aria-label={`تكبير صورة ${item.title}`}
                        >
                          <img src={photo.url} alt={photo.caption || item.title} loading="lazy" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {item.canEdit && (
                  <div className="ws-issue-controls">
                    <div className="ws-resolution-row">
                      <select
                        className="ws-disc-inline-select"
                        aria-label="تخصص الخطأ"
                        value={item.discipline}
                        disabled={isBusy}
                        onChange={(e) => void handleChangeDiscipline(item, e.target.value as IssueDiscipline)}
                      >
                        {ISSUE_DISCIPLINES.map((d) => (
                          <option key={d.code} value={d.code}>{d.label}</option>
                        ))}
                      </select>

                      <input
                        type="text"
                        className="ws-resolution-input"
                        placeholder="ملاحظة المعالجة (مثال: تم التكسير وإعادة اللياسة والاستلام)…"
                        value={resValue}
                        onChange={(e) =>
                          setResolutionDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                      />

                      {resValue.trim() !== item.resolutionNotes.trim() && (
                        <button
                          type="button"
                          className="ws-action-btn"
                          disabled={isBusy}
                          onClick={() => void handleSaveResolutionNote(item)}
                        >
                          حفظ الملاحظة
                        </button>
                      )}
                    </div>

                    <div className="ws-issue-action-bar">
                      <button
                        type="button"
                        className={`ws-action-btn ${isOpen ? 'ws-action-btn--primary' : ''}`}
                        disabled={isBusy}
                        onClick={() => void handleToggleStatus(item)}
                      >
                        {isOpen ? '✓ اعتماد المعالجة' : 'إعادة فتح'}
                      </button>

                      {item.lessonId ? (
                        <Link className="ws-lesson-saved-link" to="/lessons">
                          📌 محفوظ في بنك الدروس ✓
                        </Link>
                      ) : (
                        <button
                          type="button"
                          className="ws-action-btn ws-action-btn--lesson"
                          onClick={() => openLessonModal(item)}
                        >
                          📌 حفظ كدرس مستفاد
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {!item.canEdit && item.resolutionNotes && (
                  <p className="ws-resolution-readonly">
                    <strong>ملاحظة المعالجة:</strong> {item.resolutionNotes}
                  </p>
                )}

                <footer className="ws-note-footer">
                  <span className="ws-meta-line">
                    سجّله: {item.createdByName} · {formatSaudiDateTime(item.createdAt)}
                    {item.resolvedAt && item.resolvedByName
                      ? ` · عُولج بواسطة ${item.resolvedByName}`
                      : ''}
                  </span>
                </footer>
              </article>
            )
          })}
        </div>
      )}

      {/* Save as Lesson Learned Modal */}
      {lessonModalIssue && (
        <div
          className="ws-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="save-lesson-title"
          onClick={() => setLessonModalIssue(null)}
        >
          <div className="ws-modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="ws-modal-head">
              <h2 id="save-lesson-title">📌 حفظ كدرس مستفاد للجمعية</h2>
              <button
                type="button"
                className="ws-modal-close"
                onClick={() => setLessonModalIssue(null)}
                aria-label="إغلاق النافذة"
              >
                ×
              </button>
            </div>

            <form className="ws-modal-form" onSubmit={handleSaveLesson}>
              <div className="ws-field">
                <label htmlFor="les-title">عنوان الدرس المستفاد</label>
                <input
                  id="les-title"
                  type="text"
                  maxLength={240}
                  required
                  value={lessonTitle}
                  onChange={(e) => setLessonTitle(e.target.value)}
                />
              </div>

              <div className="ws-field">
                <label htmlFor="les-disc">البند / التخصص</label>
                <select
                  id="les-disc"
                  value={lessonDiscipline}
                  onChange={(e) => setLessonDiscipline(e.target.value as IssueDiscipline)}
                >
                  {ISSUE_DISCIPLINES.map((d) => (
                    <option key={d.code} value={d.code}>{d.label}</option>
                  ))}
                </select>
              </div>

              <div className="ws-field">
                <label htmlFor="les-mistake">ما الذي حدث؟ (ملخص الخطأ)</label>
                <textarea
                  id="les-mistake"
                  rows={2}
                  maxLength={5000}
                  required
                  value={lessonMistake}
                  onChange={(e) => setLessonMistake(e.target.value)}
                />
              </div>

              <div className="ws-field">
                <label htmlFor="les-tip">كيف نتفاداه مستقبلًا؟ (التوصية الوقائية)</label>
                <textarea
                  id="les-tip"
                  rows={3}
                  maxLength={5000}
                  required
                  placeholder="مثال: اشتراط اختبار الغمر 48 ساعة وتصويره قبل السماح بأعمال الحماية والبلاط…"
                  value={lessonPrevention}
                  onChange={(e) => setLessonPrevention(e.target.value)}
                  autoFocus
                />
              </div>

              <div className="ws-form-actions">
                <button type="submit" className="ws-primary-btn" disabled={savingLesson}>
                  {savingLesson ? 'جارٍ الحفظ…' : '📌 حفظ في بنك الدروس المستفادة'}
                </button>
                <button
                  type="button"
                  className="ws-ghost-btn"
                  onClick={() => setLessonModalIssue(null)}
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <BurstCameraModal
        open={burstCameraOpen}
        sectionBadge="⚠️ تصوير عيب / خطأ بالموقع"
        badgeVariant="danger"
        onConfirm={(files) => handleBurstPhotos(files)}
        onClose={() => setBurstCameraOpen(false)}
        onFallbackCapture={() => cameraRef.current?.click()}
      />

      {lightbox && (
        <div className="ws-lightbox" role="dialog" aria-modal="true" aria-label={lightbox.label} onClick={() => setLightbox(null)}>
          <div className="ws-lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <div className="ws-lightbox-head">
              <span>{lightbox.label}</span>
              <button type="button" className="ws-modal-close" onClick={() => setLightbox(null)} aria-label="إغلاق">×</button>
            </div>
            <img src={lightbox.url} alt={lightbox.label} />
          </div>
        </div>
      )}

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        itemName={deleteTarget?.title ?? ''}
        itemContext={deleteTarget ? `${getIssueDisciplineLabel(deleteTarget.discipline)} · ${mosqueTitle}` : ''}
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
