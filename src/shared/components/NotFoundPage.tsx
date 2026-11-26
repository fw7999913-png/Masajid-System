import { useEffect } from 'react'
import { Link } from 'react-router'
import { EmptyState } from './EmptyState'

export function NotFoundPage({ project = false }: { project?: boolean }) {
  useEffect(() => { document.title = 'الصفحة غير موجودة | مساجد' }, [])
  return (
    <EmptyState heading="h1" title={project ? 'المشروع غير موجود' : 'الصفحة غير موجودة'}>
      <p>{project ? 'تعذر العثور على هذا المشروع ضمن البيانات التجريبية.' : 'تحقق من الرابط أو عد إلى صفحة المشاريع.'}</p>
      <Link className="button-link" to="/">العودة إلى المشاريع</Link>
    </EmptyState>
  )
}
