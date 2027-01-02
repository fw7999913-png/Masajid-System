import {
  formatInvNumber,
  type InvBootstrapResponse,
  type InvOperationDto,
  type InvTabKey,
} from '../domain/contracts'
import { ApprovalsView } from './ApprovalsView'
import { HistoryView } from './HistoryView'
import { InventoryBoardView } from './InventoryBoardView'
import { InvIcon } from './InvIcons'
import { OfficialFormsView } from './OfficialFormsView'
import { OperationsView } from './OperationsView'

export function InventoryTabView({
  tab,
  bootstrap,
  onRefreshBootstrap,
  onOpenOfficialForm,
  initialFormOperation,
  onSelectYear,
  onOpenCloseYearModal,
}: {
  tab: InvTabKey
  bootstrap: InvBootstrapResponse
  onRefreshBootstrap?: () => void
  onOpenOfficialForm?: (operation: InvOperationDto) => void
  initialFormOperation?: InvOperationDto | null
  onSelectYear?: (yearNumber: number) => void
  onOpenCloseYearModal?: (yearNumber: number) => void
}) {
  const { activeYear, counts } = bootstrap
  const rawYear = activeYear?.year_number
  const yearLabel =
    typeof rawYear === 'number' && Number.isInteger(rawYear) && rawYear >= 2000 && rawYear <= 2200
      ? String(rawYear)
      : '2026'

  switch (tab) {
    case 'board':
      return <InventoryBoardView key={yearLabel} bootstrap={bootstrap} />

    case 'operations':
      return (
        <OperationsView
          key={yearLabel}
          bootstrap={bootstrap}
          onOperationCreated={onRefreshBootstrap}
        />
      )

    case 'approvals':
      return (
        <ApprovalsView
          key={yearLabel}
          bootstrap={bootstrap}
          onRefreshBootstrap={onRefreshBootstrap}
          onOpenOfficialForm={onOpenOfficialForm}
        />
      )

    case 'forms':
      return (
        <OfficialFormsView
          key={yearLabel}
          bootstrap={bootstrap}
          initialOperation={initialFormOperation}
        />
      )

    case 'log':
      return (
        <HistoryView
          key={yearLabel}
          bootstrap={bootstrap}
          onSelectYear={onSelectYear}
          onOpenOfficialForm={onOpenOfficialForm}
          onOpenCloseYearModal={onOpenCloseYearModal}
        />
      )

    case 'excel':
      return (
        <>
          <section className="inv-bento-hero" aria-label="ملفات Excel">
            <div className="inv-bento-hero-text">
              <h1>ملفات Excel</h1>
              <p>
                تصدير جداول الجرد السنوي وسجل العمليات وتفريغ استبيانات رضا المستفيد بصيغة Excel للسنة
                المالية <strong className="inv-num">{yearLabel}</strong>.
              </p>
            </div>
            <div className="inv-hero-meta">
              <span className="inv-status-pill inv-status-pill--neutral">
                الاستبيانات المسجلة:{' '}
                <strong className="inv-num">{formatInvNumber(counts.surveysCount)}</strong>
              </span>
            </div>
          </section>

          <section className="inv-bento-card">
            <div className="inv-empty-box">
              <span className="inv-empty-icon">
                <InvIcon name="excel" size={24} />
              </span>
              <h3>مركز تصدير ملفات Excel جاهز للدفعات القادمة</h3>
              <p>
                ستُضاف هنا أدوات تصدير كشف الجرد السنوي، وسجل حركات الصرف والتوريد، وتفريغ نتائج استبيان رضا
                المستفيد السنوي (<span className="inv-num">{formatInvNumber(counts.surveysCount)}</span>{' '}
                استبيان حالياً).
              </p>
            </div>
          </section>
        </>
      )
  }
}
