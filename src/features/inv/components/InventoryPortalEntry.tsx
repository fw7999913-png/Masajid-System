import { Link } from 'react-router'
import { InvIcon } from './InvIcons'
import '../styles/portalEntry.css'

export function InventoryPortalEntry() {
  return (
    <div className="inv-portal-entry-wrap">
      <Link
        to="/inv"
        className="inv-portal-entry"
        aria-label="الدخول إلى قسم المخزون والمستودع"
      >
        <span className="inv-portal-entry-main">
          <span className="inv-portal-entry-icon">
            <InvIcon name="warehouse" size={22} />
          </span>
          <span className="inv-portal-entry-copy">
            <strong>قسم المخزون والمستودع</strong>
            <span>لوحة الجرد السنوي، الصرف والتوريد، الاعتمادات، الاستمارات الرسمية (PDF) والسجل</span>
          </span>
        </span>
        <span className="inv-portal-entry-cta">
          <span>فتح قسم المخزون</span>
          <InvIcon name="arrowLeft" size={18} />
        </span>
      </Link>
    </div>
  )
}
