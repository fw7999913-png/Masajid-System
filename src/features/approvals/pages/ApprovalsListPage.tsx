// Approvals Department list page — starts directly with title, (+ طلب جديد), back link, and filters (zero repeated welcome card).
import { useEffect } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { ModuleKey, Person } from '../../../../shared/projects'
import { Icon } from '../../../shared/components/Icon'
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

  useEffect(() => {
    document.title = 'قسم الاعتمادات | نظام مساجد — جمعية عمارة بيوت الله'
  }, [])

  return (
    <div className="bento-page appr-page">
      <header className="appr-page-header">
        <div className="appr-page-header-start">
          <Link className="appr-back-pill" to={moduleKey === 'projects' ? '/' : moduleKey === 'inventory' ? '/inv' : '/mgmt'}>
            <Icon name="chevronRight" />
            <span>الرئيسية</span>
          </Link>
          <h1 className="appr-page-title">قسم الاعتمادات</h1>
        </div>

        {allowCreate && (
          <Link className="bento-new-project-btn" to={`/approvals/new?module=${moduleKey}`}>
            <Icon name="plus" />
            <span>طلب جديد</span>
          </Link>
        )}
      </header>

      <ApprovalsListWidget user={user} connected={connected} moduleKey={moduleKey} />
    </div>
  )
}
