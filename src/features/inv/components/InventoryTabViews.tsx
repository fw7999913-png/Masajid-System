import {
  formatInvNumber,
  type InvBootstrapResponse,
  type InvTabKey,
} from '../domain/contracts'
import { InventoryBoardView } from './InventoryBoardView'
import { InvIcon } from './InvIcons'

export function InventoryTabView({
  tab,
  bootstrap,
}: {
  tab: InvTabKey
  bootstrap: InvBootstrapResponse
}) {
  const { user, activeYear, counts } = bootstrap
  const yearLabel = activeYear ? formatInvNumber(activeYear.year_number) : '2026'
  const { permissions } = user

  switch (tab) {
    case 'board':
      return <InventoryBoardView bootstrap={bootstrap} />

    case 'operations':
      return (
        <>
          <section className="inv-bento-hero" aria-label="قسم الصرف والتوريد">
            <div className="inv-bento-hero-text">
              <h1>الصرف والتوريد</h1>
              <p>
                إنشاء طلبات الصرف (الداخلي والخارجي) وسلة الصرف وطلبات التوريد للسنة المالية{' '}
                <strong className="inv-num">{yearLabel}</strong>.
              </p>
            </div>
            <div className="inv-hero-meta">
              <span className="inv-status-pill">
                <InvIcon name="checkCircle" size={16} />
                <span>
                  {permissions.canCreateOperations ? 'مصرح بإنشاء العمليات وتأكيد الاستلام' : 'عرض فقط'}
                </span>
              </span>
            </div>
          </section>

          <section className="inv-bento-card">
            <div className="inv-empty-box">
              <span className="inv-empty-icon">
                <InvIcon name="operations" size={24} />
              </span>
              <h3>واجهة الصرف والتوريد جاهزة للدفعات القادمة</h3>
              <p>
                سيتم ربط اسم المسلِّم تلقائياً بحسابك الحالي (<strong>{user.fullName}</strong>) وتفعيل سلة
                الصرف وتوثيق التوريد وتأكيد الاستلام الإلكتروني واليدوي في الدفعات القادمة.
              </p>
            </div>
            <div className="inv-checklist-grid">
              <div className="inv-info-tile">
                <strong>بانتظار الاعتماد حالياً</strong>
                <span>
                  <strong className="inv-num">{formatInvNumber(counts.pendingApprovalCount)}</strong> طلب
                </span>
              </div>
              <div className="inv-info-tile">
                <strong>بانتظار تأكيد الاستلام</strong>
                <span>
                  <strong className="inv-num">{formatInvNumber(counts.awaitingReceiptCount)}</strong> عملية
                </span>
              </div>
            </div>
          </section>
        </>
      )

    case 'approvals':
      return (
        <>
          <section className="inv-bento-hero" aria-label="قسم الاعتماد">
            <div className="inv-bento-hero-text">
              <h1>الاعتماد</h1>
              <p>مراجعة طلبات الصرف والتوريد وطلبات التعديل واتخاذ قرار القبول أو الرفض أو الاسترداد.</p>
            </div>
            <div className="inv-hero-meta">
              <span
                className={`inv-status-pill${permissions.canApprove ? '' : ' inv-status-pill--neutral'}`}
              >
                <InvIcon name="approvals" size={16} />
                <span>
                  {permissions.canApprove ? 'لديك صلاحية الاعتماد' : 'صلاحية الاعتماد مخصصة للمدير'}
                </span>
              </span>
            </div>
          </section>

          <section className="inv-bento-card">
            <div className="inv-card-header">
              <h2 className="inv-card-title">
                <InvIcon name="clock" size={20} />
                <span>الطلبات المعلّقة للاعتماد</span>
              </h2>
              <span className="inv-status-pill inv-status-pill--neutral">
                <span className="inv-num">{formatInvNumber(counts.pendingApprovalCount)}</span>
                <span>معلّق</span>
              </span>
            </div>
            <div className="inv-empty-box">
              <span className="inv-empty-icon">
                <InvIcon name="approvals" size={24} />
              </span>
              <h3>
                لا توجد طلبات معلّقة للاعتماد (<span className="inv-num">{formatInvNumber(counts.pendingApprovalCount)}</span>)
              </h3>
              <p>
                ستظهر هنا طلبات الصرف والتوريد وطلبات التعديل فور إرسالها من تبويب «الصرف والتوريد» مع
                تفعيل أدوات القبول والرفض والاسترداد في الدفعات القادمة.
              </p>
            </div>
          </section>
        </>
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
