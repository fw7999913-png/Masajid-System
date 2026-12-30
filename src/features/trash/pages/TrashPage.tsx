// Unified Trash Bin Page (/trash) — accessible to ALL active authenticated users.
// Lists soft-deleted records across all 11 project-module scopes with category filters,
// search, deleted-by/timestamp metadata, instant Restore, and hierarchical parent-restore warning.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import {
  DEFAULT_TRASH_RETENTION_DAYS,
  TRASH_ENTITY_LABELS,
  TRASH_FILTER_GROUPS,
  trashDaysRemaining,
  trashEntityMatchesFilter,
  type TrashFilterGroup,
  type TrashItemRecord,
} from '../../../../shared/trash'
import { Icon } from '../../../shared/components/Icon'
import { ApiError, errorMessage } from '../../../shared/lib/api'
import { formatSaudiDateTime } from '../../../shared/lib/formatDateTime'
import { formatNumber } from '../../../shared/lib/formatNumber'
import {
  DEMO_TRASH_CHANGED_EVENT,
  demoListTrash,
  demoPopTrashItem,
  listTrashEntities,
  purgeAllTrash,
  purgeTrashEntity,
  restoreTrashEntity,
} from '../../../shared/lib/trashClient'
import { demoRestoreFromTrash } from '../../workspace/data/demoWorkspaceStore'

export function TrashPage({
  connected,
  isAdmin = false,
  onProjectsChanged,
}: {
  connected: boolean
  /** Shows permanent-delete controls; the API and PostgreSQL re-check the role. */
  isAdmin?: boolean
  onProjectsChanged?: () => void
}) {
  const [items, setItems] = useState<TrashItemRecord[]>(() =>
    connected ? [] : demoListTrash(),
  )
  const [loading, setLoading] = useState(connected)
  const [reloadTick, setReloadTick] = useState(0)
  const [filter, setFilter] = useState<TrashFilterGroup>('all')
  const [search, setSearch] = useState('')
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Hierarchical parent-deleted prompt state
  const [parentPromptItem, setParentPromptItem] = useState<TrashItemRecord | null>(null)

  // Permanent deletion (administrator only)
  const canPurge = connected && isAdmin
  const [purgeTarget, setPurgeTarget] = useState<TrashItemRecord | 'all' | null>(null)
  const [purging, setPurging] = useState(false)
  const [purgeError, setPurgeError] = useState('')

  useEffect(() => {
    document.title = 'سلة المحذوفات | نظام مساجد'
  }, [])

  useEffect(() => {
    if (!connected) {
      const sync = () => setItems(demoListTrash())
      window.addEventListener(DEMO_TRASH_CHANGED_EVENT, sync)
      return () => window.removeEventListener(DEMO_TRASH_CHANGED_EVENT, sync)
    }
    let active = true
    listTrashEntities()
      .then((list) => {
        if (!active) return
        setItems(list)
        setError('')
        setLoading(false)
      })
      .catch((err) => {
        if (!active) return
        setError(errorMessage(err))
        setLoading(false)
      })
    return () => {
      active = false
    }
  }, [connected, reloadTick])

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    return items.filter((item) => {
      if (!trashEntityMatchesFilter(item.entityType, filter)) return false
      if (!q) return true
      const hay = [
        item.title,
        item.subtitle,
        item.projectName,
        item.deletedByName,
        TRASH_ENTITY_LABELS[item.entityType],
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
  }, [items, filter, search])

  async function executeRestore(item: TrashItemRecord, restoreParent: boolean) {
    const key = `${item.entityType}:${item.entityId}`
    setBusyKey(key)
    setError('')
    setNotice('')
    try {
      if (!connected) {
        const res = demoPopTrashItem(item.entityType, item.entityId, restoreParent)
        if (res && 'error' in res && res.error === 'PARENT_DELETED') {
          setParentPromptItem(item)
          return
        }
        if (res && 'entry' in res) {
          demoRestoreFromTrash(res.entry.entityType, res.entry.snapshot)
        }
        setParentPromptItem(null)
        setItems(demoListTrash())
        setNotice(
          restoreParent
            ? `تمت استعادة «${item.title}» مع العنصر الأب بنجاح.`
            : `تمت استعادة «${item.title}» إلى مكانه الأصلي.`,
        )
        onProjectsChanged?.()
        return
      }

      const res = await restoreTrashEntity(item.entityType, item.entityId, restoreParent)
      setParentPromptItem(null)
      setNotice(
        res.restoredParent
          ? `تمت استعادة «${item.title}» مع العنصر الأب بنجاح وسُجّلت في سجل التدقيق.`
          : `تمت استعادة «${item.title}» إلى مكانه الأصلي وسُجّلت في سجل التدقيق.`,
      )
      setReloadTick((t) => t + 1)
      onProjectsChanged?.()
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.message.includes('محذوف')) {
        setParentPromptItem(item)
      } else {
        setError(errorMessage(err))
      }
    } finally {
      setBusyKey(null)
    }
  }

  async function executePurge() {
    if (!purgeTarget || purging) return
    setPurging(true)
    setPurgeError('')
    try {
      const res =
        purgeTarget === 'all'
          ? await purgeAllTrash()
          : await purgeTrashEntity(purgeTarget.entityType, purgeTarget.entityId)
      setPurgeTarget(null)
      setNotice(
        `تم الحذف النهائي لـ ${formatNumber(res.purged)} عنصر ومسح ${formatNumber(res.filesRemoved)} ملف من التخزين.`,
      )
      setReloadTick((t) => t + 1)
      onProjectsChanged?.()
    } catch (err) {
      setPurgeError(errorMessage(err))
    } finally {
      setPurging(false)
    }
  }

  function handleRestoreClick(item: TrashItemRecord) {
    if (item.parentDeleted) {
      setParentPromptItem(item)
      return
    }
    void executeRestore(item, false)
  }

  return (
    <div className="ws-page trash-page">
      <header className="ws-header-card">
        <div className="ws-header-main">
          <div>
            <nav className="ws-crumb" aria-label="مسار التنقل">
              <Link to="/">بوابة الجمعية</Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">سلة المحذوفات</span>
            </nav>
            <h1>🗑️ سلة المحذوفات</h1>
            <p className="ws-subtitle">
              جميع العناصر المحذوفة ناعمًا محفوظة بملفاتها وصورها ويمكن استعادتها فورًا إلى مكانها الأصلي
            </p>
          </div>

          <Link className="ws-ghost-btn" to="/">
            ← العودة للمشاريع
          </Link>
        </div>

        <div className="ws-toolbar">
          <label className="ws-search-box">
            <Icon name="search" />
            <input
              type="search"
              placeholder="ابحث بالاسم أو المشروع أو اسم من حذفه…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <span className="ws-count-pill">{formatNumber(filteredItems.length)} عنصر</span>
          {canPurge && items.length > 0 && (
            <button
              type="button"
              className="trash-purge-btn"
              onClick={() => {
                setPurgeError('')
                setPurgeTarget('all')
              }}
            >
              🗑 إفراغ السلة بالكامل
            </button>
          )}
        </div>

        <div className="ws-tag-bar" role="group" aria-label="تصفية المحذوفات حسب النوع">
          {TRASH_FILTER_GROUPS.map((grp) => {
            const cnt = items.filter((i) => trashEntityMatchesFilter(i.entityType, grp.key)).length
            return (
              <button
                key={grp.key}
                type="button"
                className={`ws-tag-pill${filter === grp.key ? ' is-active' : ''}`}
                aria-pressed={filter === grp.key}
                onClick={() => setFilter(grp.key)}
              >
                {grp.label} {cnt > 0 || grp.key === 'all' ? `(${formatNumber(cnt)})` : ''}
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

      {loading ? (
        <p className="ws-empty" role="status">جارٍ تحميل سلة المحذوفات…</p>
      ) : filteredItems.length === 0 ? (
        <div className="ws-empty-card">
          <p className="ws-empty-title">
            {items.length === 0
              ? 'سلة المحذوفات فارغة حاليًا.'
              : 'لا توجد عناصر محذوفة مطابقة للبحث أو التصنيف المحدد.'}
          </p>
        </div>
      ) : (
        <div className="trash-list">
          {filteredItems.map((item) => {
            const key = `${item.entityType}:${item.entityId}`
            const isBusy = busyKey === key
            return (
              <article key={key} className="trash-item-card">
                <div className="trash-item-main">
                  <div className="trash-item-badges">
                    <span className="trash-type-badge">{TRASH_ENTITY_LABELS[item.entityType]}</span>
                    {item.projectName && item.entityType !== 'project' && (
                      <span className="trash-project-badge">المشروع: {item.projectName}</span>
                    )}
                    {item.parentDeleted && (
                      <span className="trash-parent-warn">⚠️ {item.parentDeletedLabel || 'العنصر الأب محذوف'}</span>
                    )}
                  </div>

                  <h2 className="trash-item-title">{item.title}</h2>
                  {item.subtitle && <p className="trash-item-sub">{item.subtitle}</p>}

                  <p className="trash-item-meta">
                    حذفه: <strong>{item.deletedByName || 'مستخدم النظام'}</strong> ·{' '}
                    {formatSaudiDateTime(item.deletedAt)}
                  </p>
                  <p className="trash-item-remaining">
                    {(() => {
                      const days =
                        item.daysRemaining ??
                        trashDaysRemaining(item.deletedAt, DEFAULT_TRASH_RETENTION_DAYS)
                      return days === 0
                        ? 'يُحذف نهائيًا تلقائيًا في أقرب تنظيف'
                        : `يُحذف نهائيًا تلقائيًا بعد ${formatNumber(days)} ${days === 1 ? 'يوم' : 'أيام'}`
                    })()}
                  </p>
                </div>

                <div className="trash-item-actions">
                  {(!connected || canPurge) ? (
                    <>
                      <button
                        type="button"
                        className="trash-restore-btn"
                        disabled={isBusy}
                        onClick={() => handleRestoreClick(item)}
                      >
                        {isBusy ? 'جارٍ الاستعادة…' : '↺ استعادة'}
                      </button>
                      {canPurge && (
                        <button
                          type="button"
                          className="trash-purge-btn"
                          disabled={isBusy}
                          onClick={() => {
                            setPurgeError('')
                            setPurgeTarget(item)
                          }}
                        >
                          🗑 حذف نهائي
                        </button>
                      )}
                    </>
                  ) : (
                    <span className="muted-line" style={{ fontSize: '0.85rem' }}>
                      الاستعادة متاحة لمدير القسم أو مدير النظام
                    </span>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}

      {/* Permanent deletion confirmation (administrator only) */}
      {canPurge && purgeTarget && (
        <div
          className="cdm-backdrop"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="trash-purge-title"
          onClick={() => !purging && setPurgeTarget(null)}
        >
          <div className="cdm-card" onClick={(e) => e.stopPropagation()}>
            <div className="cdm-head">
              <h2 id="trash-purge-title">
                {purgeTarget === 'all' ? 'إفراغ السلة بالكامل' : 'حذف نهائي'}
              </h2>
            </div>
            <p className="cdm-reassure">
              {purgeTarget === 'all'
                ? `سيتم حذف ${formatNumber(items.length)} ${items.length === 1 ? 'عنصر' : 'عناصر'} نهائيًا مع جميع صورها ومرفقاتها من التخزين. لا يمكن التراجع عن هذا الإجراء.`
                : `سيتم حذف «${purgeTarget.title}» نهائيًا مع جميع صوره ومرفقاته من التخزين، وقد يشمل ذلك العناصر التابعة له. لا يمكن التراجع عن هذا الإجراء.`}
            </p>
            {purgeError && (
              <p className="ws-alert ws-alert--error" role="alert">
                {purgeError}
              </p>
            )}
            <div className="cdm-actions">
              <button
                type="button"
                className="cdm-cancel-btn"
                disabled={purging}
                onClick={() => setPurgeTarget(null)}
              >
                إلغاء
              </button>
              <button
                type="button"
                className="trash-purge-btn trash-purge-btn--confirm"
                disabled={purging}
                onClick={() => void executePurge()}
              >
                {purging ? 'جارٍ الحذف…' : 'تأكيد الحذف النهائي'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Hierarchical Parent Restore Prompt */}
      {parentPromptItem && (
        <div
          className="cdm-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="trash-parent-title"
          onClick={() => setParentPromptItem(null)}
        >
          <div className="cdm-card" onClick={(e) => e.stopPropagation()}>
            <div className="cdm-head">
              <h2 id="trash-parent-title">تنبيه الاستعادة الهرمية</h2>
              <button
                type="button"
                className="cdm-close-btn"
                aria-label="إغلاق"
                onClick={() => setParentPromptItem(null)}
              >
                ×
              </button>
            </div>

            <div className="cdm-item-box">
              <div className="cdm-item-text">
                <strong className="cdm-item-name">{parentPromptItem.title}</strong>
                <span className="cdm-item-context">
                  {parentPromptItem.parentDeletedLabel || `المشروع الأب محذوف: ${parentPromptItem.projectName}`}
                </span>
              </div>
            </div>

            <p className="cdm-reassure">
              لا يمكن استعادة هذا العنصر الفرعي بمفرده بينما العنصر الأب محذوف. يمكنك استعادتهما معًا الآن أو إلغاء العملية واستعادة المشروع الأب أولًا.
            </p>

            <div className="cdm-actions">
              <button
                type="button"
                className="cdm-cancel-btn"
                onClick={() => setParentPromptItem(null)}
              >
                إلغاء
              </button>
              <button
                type="button"
                className="trash-restore-btn"
                disabled={busyKey !== null}
                onClick={() => void executeRestore(parentPromptItem, true)}
              >
                ↺ استعادتهما معًا
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
