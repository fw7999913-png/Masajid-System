import {
  formatInvNumber,
  type InvBootstrapResponse,
  type InvTabKey,
} from '../domain/contracts'
import { ApprovalsView } from './ApprovalsView'
import { InventoryBoardView } from './InventoryBoardView'
import { InvIcon } from './InvIcons'
import { OperationsView } from './OperationsView'

export function InventoryTabView({
  tab,
  bootstrap,
  onRefreshBootstrap,
}: {
  tab: InvTabKey
  bootstrap: InvBootstrapResponse
  onRefreshBootstrap?: () => void
}) {
  const { activeYear, counts } = bootstrap
  const rawYear = activeYear?.year_number
  const yearLabel =
    typeof rawYear === 'number' && Number.isInteger(rawYear) && rawYear >= 2000 && rawYear <= 2200
      ? String(rawYear)
      : '2026'

  switch (tab) {
    case 'board':
      return <InventoryBoardView bootstrap={bootstrap} />

    case 'operations':
      return (
        <OperationsView
          bootstrap={bootstrap}
          onOperationCreated={onRefreshBootstrap}
        />
      )

    case 'approvals':
      return (
        <ApprovalsView
          bootstrap={bootstrap}
          onRefreshBootstrap={onRefreshBootstrap}
        />
      )

    case 'forms':
      return (
        <>
          <section className="inv-bento-hero" aria-label="الاستمارات الرسمية PDF">
            <div className="inv-bento-hero-text">
              <h1>الاستمارات الرسمية (PDF)</h1>
              <p>إصدار وطباعة القوالب الرسمية المعتمدة لجمعية عمارة بيوت الله بصيغة PDF.</p>
            </div>
            <div className="inv-hero-meta">
              <span className="inv-status-pill inv-status-pill--neutral">
                السنة المالية <strong className="inv-num">{yearLabel}</strong>
              </span>
            </div>
          </section>

          <section className="inv-bento-card">
            <div className="inv-empty-box">
              <span className="inv-empty-icon">
                <InvIcon name="forms" size={24} />
              </span>
              <h3>قوالب الاستمارات الرسمية (PDF) جاهزة للربط</h3>
              <p>
                سيُفعَّل في الدفعات القادمة توليد وطباعة محاضر التسليم والاستلام وإقرارات التوريد واستمارات
                الأقسام الستة مع التوقيع الإلكتروني ورمز QR.
              </p>
            </div>
          </section>
        </>
      )

    case 'log':
      return (
        <>
          <section className="inv-bento-hero" aria-label="سجل عمليات المخزون">
            <div className="inv-bento-hero-text">
              <h1>السجل</h1>
              <p>
                أرشيف عمليات الصرف والتوريد والمرفقات واستبيانات رضا المستفيد للسنة المالية{' '}
                <strong className="inv-num">{yearLabel}</strong>.
              </p>
            </div>
            <div className="inv-hero-meta">
              <span className="inv-status-pill inv-status-pill--neutral">
                المكتملة: <strong className="inv-num">{formatInvNumber(counts.completedCount)}</strong>
              </span>
              <span className="inv-status-pill inv-status-pill--neutral">
                الاستبيانات: <strong className="inv-num">{formatInvNumber(counts.surveysCount)}</strong>
              </span>
            </div>
          </section>

          <section className="inv-bento-card">
            <div className="inv-empty-box">
              <span className="inv-empty-icon">
                <InvIcon name="log" size={24} />
              </span>
              <h3>
                السجل فارغ حالياً (<span className="inv-num">{formatInvNumber(counts.completedCount)}</span> عملية مكتملة)
              </h3>
              <p>
                تُعرض هنا جميع العمليات المعتمدة والمستلمة، وعدد الاستبيانات المرتبطة بها حالياً{' '}
                <strong className="inv-num">{formatInvNumber(counts.surveysCount)}</strong>.
              </p>
            </div>
          </section>
        </>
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
