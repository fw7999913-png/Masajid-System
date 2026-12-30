import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import type { ProjectRecord } from '../../shared/projects'
import { Icon } from '../shared/components/Icon'
import { useNavigationGuard } from '../shared/lib/unsavedGuard'

type SheetStep = null | 'menu' | 'pick-visit' | 'pick-forms'

function extractActiveProjectId(pathname: string): string | null {
  const match = pathname.match(/^\/projects\/([^/]+)/)
  if (!match || !match[1] || match[1] === 'new') return null
  return decodeURIComponent(match[1])
}

export function MobileBottomNav({
  projects,
}: {
  projects: readonly ProjectRecord[]
}) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const { guardNavigation } = useNavigationGuard()
  const [sheetStep, setSheetStep] = useState<SheetStep>(null)

  const activeProjectId = extractActiveProjectId(pathname)

  useEffect(() => {
    if (!sheetStep) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setSheetStep(null)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [sheetStep])

  function goTo(target: string) {
    setSheetStep(null)
    if (pathname === target) return
    guardNavigation(() => {
      navigate(target)
    })
  }

  function handleFormsTabClick() {
    if (activeProjectId) {
      goTo(`/projects/${encodeURIComponent(activeProjectId)}/forms`)
      return
    }
    if (projects.length === 1) {
      goTo(`/projects/${encodeURIComponent(projects[0]!.id)}/forms`)
      return
    }
    setSheetStep('pick-forms')
  }

  function handleStartVisit() {
    if (activeProjectId) {
      goTo(`/projects/${encodeURIComponent(activeProjectId)}/daily-followup`)
      return
    }
    if (projects.length === 1) {
      goTo(`/projects/${encodeURIComponent(projects[0]!.id)}/daily-followup`)
      return
    }
    setSheetStep('pick-visit')
  }

  function handleStartForm() {
    if (activeProjectId) {
      goTo(`/projects/${encodeURIComponent(activeProjectId)}/forms`)
      return
    }
    if (projects.length === 1) {
      goTo(`/projects/${encodeURIComponent(projects[0]!.id)}/forms`)
      return
    }
    setSheetStep('pick-forms')
  }

  const isHomeActive = pathname === '/' || pathname === '/portal'
  const isFormsActive = pathname.includes('/forms')
  const isProfileActive =
    pathname === '/profile'
    || pathname === '/account'
    || pathname === '/trash'
    || pathname.startsWith('/admin')
  const isProjectsActive =
    pathname === '/projects'
    || (pathname.startsWith('/projects/') && !isFormsActive)

  return (
    <>
      <nav className="mobile-bottom-nav no-print" aria-label="التنقل السفلي السريع">
        <button
          type="button"
          className={`mobile-bottom-item${isHomeActive ? ' is-active' : ''}`}
          aria-current={isHomeActive ? 'page' : undefined}
          onClick={() => goTo('/')}
        >
          <Icon name="home" />
          <span>الرئيسية</span>
        </button>

        <button
          type="button"
          className={`mobile-bottom-item${isProjectsActive ? ' is-active' : ''}`}
          aria-current={isProjectsActive ? 'page' : undefined}
          onClick={() => goTo('/projects')}
        >
          <Icon name="mosque" />
          <span>المشاريع</span>
        </button>

        <div className="mobile-bottom-fab-slot">
          <button
            type="button"
            className={`mobile-bottom-fab${sheetStep === 'menu' ? ' is-open' : ''}`}
            aria-label="إجراءات سريعة جديدة"
            aria-expanded={sheetStep !== null}
            onClick={() => setSheetStep((prev) => (prev ? null : 'menu'))}
          >
            <Icon name="plus" />
          </button>
        </div>

        <button
          type="button"
          className={`mobile-bottom-item${isFormsActive ? ' is-active' : ''}`}
          aria-current={isFormsActive ? 'page' : undefined}
          onClick={handleFormsTabClick}
        >
          <Icon name="layers" />
          <span>الاستمارات</span>
        </button>

        <button
          type="button"
          className={`mobile-bottom-item${isProfileActive ? ' is-active' : ''}`}
          aria-current={isProfileActive ? 'page' : undefined}
          onClick={() => goTo('/profile')}
        >
          <Icon name="user" />
          <span>البروفايل</span>
        </button>
      </nav>

      {sheetStep && (
        <div
          className="quick-action-sheet-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-label="قائمة الإجراءات السريعة"
          onClick={() => setSheetStep(null)}
        >
          <div className="quick-action-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="quick-action-sheet-handle" aria-hidden="true" />

            {sheetStep === 'menu' && (
              <>
                <div className="quick-action-sheet-head">
                  <h2>إجراء سريع</h2>
                  <button
                    type="button"
                    className="quick-action-sheet-close"
                    aria-label="إغلاق"
                    onClick={() => setSheetStep(null)}
                  >
                    <Icon name="close" />
                  </button>
                </div>

                <div className="quick-action-sheet-list">
                  <button
                    type="button"
                    className="quick-action-sheet-btn"
                    onClick={handleStartVisit}
                  >
                    <span className="bento-action-icon bento-action-icon--mint" aria-hidden="true">
                      <Icon name="camera" />
                    </span>
                    <span className="quick-action-sheet-text">
                      <strong>تسجيل زيارة ميدانية</strong>
                      <span>توثيق الصور والأوسمة والمتابعة اليومية</span>
                    </span>
                    <Icon name="chevronLeft" className="quick-action-sheet-caret" />
                  </button>

                  <button
                    type="button"
                    className="quick-action-sheet-btn"
                    onClick={handleStartForm}
                  >
                    <span className="bento-action-icon bento-action-icon--sand" aria-hidden="true">
                      <Icon name="layers" />
                    </span>
                    <span className="quick-action-sheet-text">
                      <strong>فتح استمارة</strong>
                      <span>استعراض وتعبئة الاستمارات الهندسية الـ 41</span>
                    </span>
                    <Icon name="chevronLeft" className="quick-action-sheet-caret" />
                  </button>

                  <button
                    type="button"
                    className="quick-action-sheet-btn"
                    onClick={() => goTo('/projects/new')}
                  >
                    <span className="bento-action-icon bento-action-icon--sky" aria-hidden="true">
                      <Icon name="plus" />
                    </span>
                    <span className="quick-action-sheet-text">
                      <strong>إضافة مشروع</strong>
                      <span>إنشاء ملف مشروع مسجد جديد</span>
                    </span>
                    <Icon name="chevronLeft" className="quick-action-sheet-caret" />
                  </button>
                </div>
              </>
            )}

            {(sheetStep === 'pick-visit' || sheetStep === 'pick-forms') && (
              <>
                <div className="quick-action-sheet-head">
                  <h2>
                    {sheetStep === 'pick-visit'
                      ? 'اختر المسجد لتسجيل الزيارة'
                      : 'اختر المسجد لفتح الاستمارات'}
                  </h2>
                  <button
                    type="button"
                    className="quick-action-sheet-close"
                    aria-label="إغلاق"
                    onClick={() => setSheetStep(null)}
                  >
                    <Icon name="close" />
                  </button>
                </div>

                {projects.length === 0 ? (
                  <p className="quick-action-sheet-empty">
                    لا توجد مشاريع مسجّلة حاليًا. يمكنك إضافة مشروع جديد أولًا.
                  </p>
                ) : (
                  <div className="quick-action-sheet-projects">
                    {projects.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="quick-action-sheet-project-btn"
                        onClick={() =>
                          goTo(
                            `/projects/${encodeURIComponent(p.id)}/${
                              sheetStep === 'pick-visit' ? 'daily-followup' : 'forms'
                            }`,
                          )
                        }
                      >
                        <span className="bento-action-icon bento-action-icon--mint" aria-hidden="true">
                          <Icon name="mosque" />
                        </span>
                        <span className="quick-action-sheet-text">
                          <strong>{p.mosqueName || p.name}</strong>
                          <span>{p.area ? `${p.area} • ` : ''}{p.name}</span>
                        </span>
                        <Icon name="chevronLeft" className="quick-action-sheet-caret" />
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  )
}
