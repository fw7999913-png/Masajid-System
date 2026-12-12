import { useEffect } from 'react'
import { Link } from 'react-router'
import { EmptyState } from './EmptyState'

export function NotFoundPage({ project = false, connected = false }: { project?: boolean; connected?: boolean }) {
  useEffect(() => { document.title = 'الصفحة غير موجودة | مساجد' }, [])
  const projectMessage = connected
    ? 'تعذر العثور على هذا المشروع أو لم تعد لديك صلاحية الوصول إليه.'
    : 'تعذر العثور على هذا المشروع ضمن البيانات التجريبية.'
  return (
    <EmptyState heading="h1" title={project ? 'المشروع غير موجود' : 'الصفحة غير موجودة'}>
      <p>{project ? projectMessage : 'تحقق من الرابط أو عد إلى صفحة المشاريع.'}</p>
      <Link className="button-link" to="/">العودة إلى المشاريع</Link>
    </EmptyState>
  )
}
