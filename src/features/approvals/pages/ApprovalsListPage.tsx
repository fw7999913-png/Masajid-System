// Approvals Department list page — starts directly with title + count subtitle on right,
// (+ طلب جديد) + (الرئيسية) aligned cleanly on left in one single row (no repeated welcome or duplicate button).
import { useCallback, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { ModuleKey, Person } from '../../../../shared/projects'
import { Icon } from '../../../shared/components/Icon'
import { formatNumber } from '../../../shared/lib/formatNumber'
import { canCreateApprovals } from '../../../shared/lib/moduleAccess'
import { ApprovalsListWidget } from '../components/ApprovalsListWidget'

function parseModule(raw: string | null): ModuleKey {
  if (raw === 'inventory' || raw === 'management') return raw
  return 'projects'
}

export function ApprovalsListPage({
  user,
  connected,
}: {
  user: Person
  connected: boolean
}) {
  const [searchParams] = useSearchParams()
  const moduleKey = parseModule(searchParams.get('module'))
  const allowCreate = canCreateApprovals(user, moduleKey)
  const [stats, setStats] = useState<{ total: number; pendingMine: number } | null>(null)

  const handleStatsChange = useCallback((next: { total: number; pendingMine: number }) => {
    setStats(next)
  }, [])

  useEffect(() => {
    document.title = 'قسم الاعتمادات | نظام مساجد — جمعية عمارة بيوت الله'
  }, [])

  const homePath = moduleKey === 'projects' ? '/' : moduleKey === 'inventory' ? '/inv' : '/mgmt'

  return (
    <div className="bento-page appr-page">
      <header className="appr-page-header">
        <div className="appr-page-title-block">
          <h1 className="appr-page-title">قسم الاعتمادات</h1>
          {stats !== null && (
            <p className="appr-page-subtitle">
              {formatNumber(stats.total)} {stats.total === 1 ? 'طلب' : 'طلبات'} • {formatNumber(stats.pendingMine)} بانتظار اعتمادك
            </p>
          )}
        </div>

        <div className="appr-page-header-actions">
          {allowCreate && (
            <Link className="appr-primary-pill" to={`/approvals/new?module=${moduleKey}`}>
              <Icon name="plus" />
              <span>طلب جديد</span>
            </Link>
          )}
          <Link className="appr-ghost-link" to={homePath}>
            <span>الرئيسية</span>
          </Link>
        </div>
      </header>

      <ApprovalsListWidget
        user={user}
        connected={connected}
        moduleKey={moduleKey}
        hideEmptyCreateBtn
        onStatsChange={handleStatsChange}
      />
    </div>
  )
}
