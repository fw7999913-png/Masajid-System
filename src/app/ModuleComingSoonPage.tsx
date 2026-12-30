import { useEffect } from 'react'
import { Link } from 'react-router'
import { Icon } from '../shared/components/Icon'

export function ModuleComingSoonPage({
  title,
  description,
  icon,
  tone,
}: {
  title: string
  description: string
  icon: 'box' | 'briefcase'
  tone: 'sand' | 'sky'
}) {
  useEffect(() => {
    document.title = `${title} | نظام مساجد`
  }, [title])

  return (
    <div className="bento-page bento-soon-page">
      <section className="bento-card bento-soon-card" aria-labelledby="module-soon-title">
        <span className={`bento-action-icon bento-action-icon--${tone} bento-soon-icon`} aria-hidden="true">
          <Icon name={icon} />
        </span>
        <span className="bento-status-pill bento-status-pill--soon">قيد التجهيز</span>
        <h1 id="module-soon-title">{title}</h1>
        <p className="bento-soon-desc">{description}</p>
        <p className="bento-soon-note">
          سيتم تفعيل هذا القسم مباشرة داخل نفس المنصة وبنفس حساب الدخول فور اكتمال تجهيزه.
        </p>
        <div className="bento-soon-actions">
          <Link className="button-link" to="/">
            الانتقال إلى إدارة المشاريع
          </Link>
          <Link className="button-secondary" to="/portal">
            العودة إلى بوابة الجمعية
          </Link>
        </div>
      </section>
    </div>
  )
}
