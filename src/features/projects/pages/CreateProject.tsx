import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import type { FileChoice, Person } from '../../../../shared/projects'
import { ConfirmDeleteModal } from '../../../shared/components/ConfirmDeleteModal'
import { Icon } from '../../../shared/components/Icon'
import { LabelManagerModal } from '../../../shared/components/LabelManagerModal'
import { api, errorMessage } from '../../../shared/lib/api'
import { useCustomLabels } from '../../../shared/lib/customLabels'
import { softDeleteEntity } from '../../../shared/lib/trashClient'

type MosqueMode = 'existing' | 'new'
type ProjectNature = 'independent' | 'shared'

const PROJECT_TYPE_META_KEY = 'masajid:project-type-meta:v1'

function normalizeArabicSearch(value: string): string {
  return value
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .trim()
    .toLocaleLowerCase('ar')
}

function saveProjectTypeMeta(projectId: string, projectTypeLabel: string): void {
  if (!projectTypeLabel.trim()) return
  try {
    if (typeof localStorage === 'undefined') return
    const raw = localStorage.getItem(PROJECT_TYPE_META_KEY)
    const existing = raw ? (JSON.parse(raw) as Record<string, string>) : {}
    existing[projectId] = projectTypeLabel.trim()
    localStorage.setItem(PROJECT_TYPE_META_KEY, JSON.stringify(existing))
  } catch {
    // Ignore storage restrictions
  }
}

export function CreateProject({
  user,
  files,
  connected = true,
}: {
  user: Person
  files: FileChoice[]
  connected?: boolean
}) {
  useEffect(() => {
    document.title = 'إنشاء مشروع جديد | مساجد'
  }, [])

  const navigate = useNavigate()
  const [deletedMosqueIds, setDeletedMosqueIds] = useState<string[]>([])
  const [deleteMosqueTarget, setDeleteMosqueTarget] = useState<FileChoice | null>(null)
  const [deletingMosque, setDeletingMosque] = useState(false)
  const [deleteMosqueError, setDeleteMosqueError] = useState('')

  const availableFiles = useMemo(
    () => files.filter((f) => !deletedMosqueIds.includes(f.id)),
    [files, deletedMosqueIds],
  )
  const ownFiles = useMemo(() => availableFiles.filter((f) => f.ownerId === user.id), [availableFiles, user.id])
  const otherOwners = useMemo(() => {
    const map = new Map<string, string>()
    for (const f of availableFiles) {
      if (f.ownerId !== user.id) map.set(f.ownerId, f.ownerName)
    }
    return Array.from(map.entries())
  }, [availableFiles, user.id])

  // 1. Mosque selection (existing registered mosque with search vs. new mosque)
  const [mosqueMode, setMosqueMode] = useState<MosqueMode>(() =>
    ownFiles.length > 0 ? 'existing' : 'new',
  )
  const [mosqueSearch, setMosqueSearch] = useState('')
  const [selectedOwnFileId, setSelectedOwnFileId] = useState('')
  const [newMosqueName, setNewMosqueName] = useState('')
  const [newMosqueDistrict, setNewMosqueDistrict] = useState('')

  // 2. Project name & Project type (with customizable label manager)
  const [projectName, setProjectName] = useState('')
  const {
    labels: projectTypes,
    saving: savingLabels,
    addLabel: addProjectType,
    renameLabel: renameProjectType,
    deleteLabel: deleteProjectType,
    resetLabels: resetProjectTypes,
  } = useCustomLabels('projectTypes', connected)
  const [selectedTypeId, setSelectedTypeId] = useState<string>('')
  const [labelManagerOpen, setLabelManagerOpen] = useState(false)

  // 3. Project nature (independent vs. shared + co-supervisors)
  const [nature, setNature] = useState<ProjectNature>('independent')
  const [coSupervisorIds, setCoSupervisorIds] = useState<string[]>([])
  const [coMosqueFiles, setCoMosqueFiles] = useState<Record<string, string>>({})

  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const selectedOwnFile = useMemo(
    () => ownFiles.find((f) => f.id === selectedOwnFileId) ?? null,
    [ownFiles, selectedOwnFileId],
  )

  async function handleConfirmDeleteMosque() {
    if (!deleteMosqueTarget) return
    setDeletingMosque(true)
    setDeleteMosqueError('')
    try {
      await softDeleteEntity('mosque', deleteMosqueTarget.id)
      setDeletedMosqueIds((prev) => [...prev, deleteMosqueTarget.id])
      if (selectedOwnFileId === deleteMosqueTarget.id) setSelectedOwnFileId('')
      setDeleteMosqueTarget(null)
    } catch (err) {
      setDeleteMosqueError(errorMessage(err))
    } finally {
      setDeletingMosque(false)
    }
  }

  const filteredOwnFiles = useMemo(() => {
    const q = normalizeArabicSearch(mosqueSearch)
    if (!q) return ownFiles
    return ownFiles.filter((f) => {
      const hay = normalizeArabicSearch(`${f.name} ${f.location ?? ''}`)
      return hay.includes(q)
    })
  }, [ownFiles, mosqueSearch])

  const effectiveSelectedType = useMemo(
    () => projectTypes.find((t) => t.id === selectedTypeId) ?? null,
    [projectTypes, selectedTypeId],
  )

  function handleCancel() {
    navigate('/')
  }

  function toggleCoSupervisor(ownerId: string, checked: boolean) {
    setCoSupervisorIds((prev) =>
      checked ? (prev.includes(ownerId) ? prev : [...prev, ownerId]) : prev.filter((id) => id !== ownerId),
    )
    if (!checked) {
      setCoMosqueFiles((prev) => {
        const next = { ...prev }
        delete next[ownerId]
        return next
      })
    }
    setError('')
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')

    const cleanName = projectName.trim()
    if (!cleanName) {
      setError('أدخل اسم المشروع أولًا.')
      return
    }

    if (mosqueMode === 'existing') {
      if (!selectedOwnFileId) {
        setError('اختر مسجدًا مسجّلًا من القائمة أو انتقل إلى خيار «مسجد جديد».')
        return
      }
    } else if (!newMosqueName.trim()) {
      setError('أدخل اسم المسجد الجديد.')
      return
    }

    const isShared = nature === 'shared'
    if (isShared && coSupervisorIds.length === 0) {
      setError('اختر مشرفًا مشاركًا واحدًا على الأقل للمشروع المشترك.')
      return
    }

    const coFileIds: string[] = []
    if (isShared) {
      for (const coId of coSupervisorIds) {
        const fid = coMosqueFiles[coId]
        if (!fid) {
          const coName = otherOwners.find(([id]) => id === coId)?.[1] ?? 'المشرف المشارك'
          setError(`اختر ملف المسجد الخاص بـ ${coName}.`)
          return
        }
        coFileIds.push(fid)
      }
    }

    const managerIds = isShared ? [user.id, ...coSupervisorIds] : [user.id]
    const payload =
      mosqueMode === 'new'
        ? {
            name: cleanName,
            kind: nature,
            managerIds,
            mosqueIds: coFileIds,
            newMosque: {
              name: newMosqueName.trim(),
              location: newMosqueDistrict.trim() || undefined,
            },
          }
        : {
            name: cleanName,
            kind: nature,
            managerIds,
            mosqueIds: [selectedOwnFileId, ...coFileIds],
          }

    setSaving(true)
    try {
      const { id } = await api<{ id: string }>('projects', 'POST', payload)
      if (effectiveSelectedType) {
        saveProjectTypeMeta(id, effectiveSelectedType.label)
      }
      navigate('/projects/' + encodeURIComponent(id), { replace: true })
    } catch (err) {
      setError(errorMessage(err))
      setSaving(false)
    }
  }

  return (
    <div className="cp-page">
      <header className="cp-header">
        <div className="cp-header-text">
          <h1>إنشاء مشروع جديد</h1>
          <p>أدخل البيانات الأساسية لبدء المتابعة الميدانية مباشرة</p>
        </div>
        <button type="button" className="cp-back-btn" onClick={handleCancel}>
          <span>← تراجع</span>
        </button>
      </header>

      <form className="cp-form" onSubmit={(e) => void handleSubmit(e)} noValidate>
        {/* 1. Mosque Selection */}
        <section className="cp-section" aria-labelledby="cp-mosque-heading">
          <div className="cp-section-head">
            <h2 id="cp-mosque-heading" className="cp-section-title">
              <span className="cp-step-badge" aria-hidden="true">1</span>
              <span>اختيار المسجد</span>
            </h2>
          </div>

          <div className="cp-segmented" role="group" aria-label="طريقة اختيار المسجد">
            <button
              type="button"
              className={`cp-seg-btn${mosqueMode === 'existing' ? ' is-active' : ''}`}
              aria-pressed={mosqueMode === 'existing'}
              onClick={() => {
                setMosqueMode('existing')
                setError('')
              }}
            >
              مسجد مسجّل حاليًا
            </button>
            <button
              type="button"
              className={`cp-seg-btn${mosqueMode === 'new' ? ' is-active' : ''}`}
              aria-pressed={mosqueMode === 'new'}
              onClick={() => {
                setMosqueMode('new')
                setError('')
              }}
            >
              + مسجد جديد
            </button>
          </div>

          {mosqueMode === 'existing' ? (
            <>
              {ownFiles.length > 0 ? (
                <>
                  <div className="cp-field">
                    <label htmlFor="cp-mosque-search">بحث سريع في المساجد المسجّلة</label>
                    <div className="cp-search-row">
                      <span className="cp-search-icon" aria-hidden="true">
                        <Icon name="search" />
                      </span>
                      <input
                        id="cp-mosque-search"
                        type="search"
                        placeholder="ابحث باسم المسجد أو الحي…"
                        value={mosqueSearch}
                        onChange={(e) => setMosqueSearch(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="cp-field">
                    <label htmlFor={`file-${user.id}`}>ملف المسجد · {user.name}</label>
                    <select
                      id={`file-${user.id}`}
                      name={`file-${user.id}`}
                      value={selectedOwnFileId}
                      onChange={(e) => {
                        setSelectedOwnFileId(e.target.value)
                        setError('')
                      }}
                      required
                    >
                      <option value="" disabled>
                        اختر ملف المسجد
                      </option>
                      {filteredOwnFiles.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.location ? `${f.name} — ${f.location}` : f.name}
                        </option>
                      ))}
                    </select>
                    {filteredOwnFiles.length === 0 && (
                      <p className="cp-hint">لا توجد نتائج مطابقة للبحث. جرّب عبارة أخرى أو اختر «+ مسجد جديد».</p>
                    )}
                    {connected && selectedOwnFile && (
                      <div>
                        <button
                          type="button"
                          className="soft-delete-btn"
                          onClick={() => {
                            setDeleteMosqueError('')
                            setDeleteMosqueTarget(selectedOwnFile)
                          }}
                        >
                          🗑️ حذف ملف المسجد المحدد
                        </button>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <p className="cp-hint">
                  لا يوجد مسجد مسجّل في مساحة عملك بعد. انتقل إلى «+ مسجد جديد» لإضافته مباشرة مع المشروع.
                </p>
              )}
            </>
          ) : (
            <div className="cp-two-col">
              <div className="cp-field">
                <label htmlFor="cp-new-mosque-name">اسم المسجد</label>
                <input
                  id="cp-new-mosque-name"
                  type="text"
                  maxLength={200}
                  required
                  placeholder="مثال: جامع الراجحي"
                  value={newMosqueName}
                  onChange={(e) => {
                    setNewMosqueName(e.target.value)
                    setError('')
                  }}
                />
              </div>

              <div className="cp-field">
                <label htmlFor="cp-new-mosque-district">الحي</label>
                <input
                  id="cp-new-mosque-district"
                  type="text"
                  maxLength={200}
                  placeholder="مثال: حي النرجس"
                  value={newMosqueDistrict}
                  onChange={(e) => setNewMosqueDistrict(e.target.value)}
                />
              </div>
            </div>
          )}
        </section>

        {/* 2. Project Name & Project Type */}
        <section className="cp-section" aria-labelledby="cp-basics-heading">
          <div className="cp-section-head">
            <h2 id="cp-basics-heading" className="cp-section-title">
              <span className="cp-step-badge" aria-hidden="true">2</span>
              <span>اسم المشروع ونوعه</span>
            </h2>
          </div>

          <div className="cp-field">
            <label htmlFor="cp-project-name">اسم المشروع</label>
            <input
              id="cp-project-name"
              name="name"
              type="text"
              maxLength={200}
              required
              placeholder="مثال: ترميم دورات المياه وتأهيل الميضأة"
              value={projectName}
              onChange={(e) => {
                setProjectName(e.target.value)
                setError('')
              }}
            />
          </div>

          <div className="cp-field">
            <div className="cp-chips-head">
              <span className="cp-field-label">نوع المشروع</span>
              <button
                type="button"
                className="lm-trigger-btn"
                onClick={() => setLabelManagerOpen(true)}
              >
                ✏️ إدارة التسميات
              </button>
            </div>

            <div className="cp-chips-row" role="group" aria-label="نوع المشروع">
              {projectTypes.map((item) => {
                const active = effectiveSelectedType?.id === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`cp-chip${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => setSelectedTypeId((prev) => (prev === item.id ? '' : item.id))}
                  >
                    {item.label}
                  </button>
                )
              })}
            </div>
          </div>
        </section>

        {/* 3. Project Nature (Independent vs. Shared) */}
        <section className="cp-section" aria-labelledby="cp-nature-heading">
          <div className="cp-section-head">
            <h2 id="cp-nature-heading" className="cp-section-title">
              <span className="cp-step-badge" aria-hidden="true">3</span>
              <span>طبيعة المشروع</span>
            </h2>
          </div>

          <div className="cp-segmented" role="group" aria-label="طبيعة المشروع">
            <button
              type="button"
              className={`cp-seg-btn${nature === 'independent' ? ' is-active' : ''}`}
              aria-pressed={nature === 'independent'}
              onClick={() => {
                setNature('independent')
                setError('')
              }}
            >
              مستقل
            </button>
            <button
              type="button"
              className={`cp-seg-btn${nature === 'shared' ? ' is-active' : ''}`}
              aria-pressed={nature === 'shared'}
              onClick={() => {
                setNature('shared')
                setError('')
              }}
            >
              مشترك
            </button>
          </div>

          {nature === 'shared' && (
            <>
              <fieldset className="cp-partners-box">
                <legend>المشرفون المشاركون</legend>
                {otherOwners.length === 0 ? (
                  <p className="cp-hint">لا يوجد مشرفون آخرون بملفات مساجد مسجّلة حاليًا.</p>
                ) : (
                  <div className="cp-partners-grid">
                    {otherOwners.map(([ownerId, ownerName]) => {
                      const checked = coSupervisorIds.includes(ownerId)
                      return (
                        <label
                          key={ownerId}
                          className={`cp-partner-check${checked ? ' is-checked' : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => toggleCoSupervisor(ownerId, e.target.checked)}
                          />
                          <span>{ownerName}</span>
                        </label>
                      )
                    })}
                  </div>
                )}
              </fieldset>

              {coSupervisorIds.map((coId) => {
                const ownerName = otherOwners.find(([id]) => id === coId)?.[1] ?? 'المشرف المشارك'
                const ownerFiles = files.filter((f) => f.ownerId === coId)
                return (
                  <div key={coId} className="cp-field">
                    <label htmlFor={`file-${coId}`}>ملف المسجد · {ownerName}</label>
                    <select
                      id={`file-${coId}`}
                      name={`file-${coId}`}
                      value={coMosqueFiles[coId] ?? ''}
                      onChange={(e) => {
                        const val = e.target.value
                        setCoMosqueFiles((prev) => ({ ...prev, [coId]: val }))
                        setError('')
                      }}
                      required
                    >
                      <option value="" disabled>
                        اختر ملف المسجد
                      </option>
                      {ownerFiles.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.location ? `${f.name} — ${f.location}` : f.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )
              })}
            </>
          )}
        </section>

        {error && (
          <p className="cp-error" role="alert">
            {error}
          </p>
        )}

        <footer className="cp-footer">
          <div className="cp-footer-actions">
            <button type="button" className="button-secondary" onClick={handleCancel}>
              إلغاء / تراجع
            </button>
            <button type="submit" className="button-link" disabled={saving}>
              {saving ? 'جارٍ الحفظ…' : 'حفظ المشروع'}
            </button>
          </div>
        </footer>
      </form>

      <LabelManagerModal
        open={labelManagerOpen}
        title="إدارة تسميات نوع المشروع"
        items={projectTypes}
        saving={savingLabels}
        onClose={() => setLabelManagerOpen(false)}
        onAdd={addProjectType}
        onRename={renameProjectType}
        onDelete={deleteProjectType}
        onReset={resetProjectTypes}
      />

      <ConfirmDeleteModal
        open={deleteMosqueTarget !== null}
        itemName={deleteMosqueTarget?.name ?? ''}
        itemContext={deleteMosqueTarget?.location ? `الحي: ${deleteMosqueTarget.location}` : undefined}
        requireCheckbox
        busy={deletingMosque}
        error={deleteMosqueError}
        onConfirm={handleConfirmDeleteMosque}
        onCancel={() => {
          setDeleteMosqueTarget(null)
          setDeleteMosqueError('')
        }}
      />
    </div>
  )
}
