import { expect, test, type Page } from '@playwright/test'

async function login(page: Page, name: string, password: string) {
  await page.getByLabel('اسم الدخول').fill(name)
  await page.getByLabel('كلمة المرور').fill(password)
  await page.getByRole('button', { name: 'دخول', exact: true }).click()
}

async function openSidebarIfMobile(page: Page) {
  const mobileToggle = page.getByRole('button', { name: 'فتح القائمة الجانبية' })
  if (await mobileToggle.isVisible()) {
    const expanded = await mobileToggle.getAttribute('aria-expanded')
    if (expanded !== 'true') await mobileToggle.click()
  }
}

async function logout(page: Page) {
  await openSidebarIfMobile(page)
  await page.locator('aside.app-sidebar').getByRole('button', { name: 'تسجيل الخروج' }).click()
}

function projectItems(page: Page) {
  return page.locator('.portal-table tbody tr, article.portal-card')
}

test('login protects deep links; create, edit, sidebar project switcher and reopen an independent project', async ({ page }, info) => {
  const name = 'مشروع مستقل ' + info.project.name
  await page.goto('/projects/new')
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible()
  await expect(page.getByLabel('اسم المشروع')).toHaveCount(0)
  await login(page, 'supervisor1', 'incorrect-test-input')
  await expect(page.getByRole('alert')).toContainText('غير صحيحة')
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)
  await page.getByLabel('اسم المشروع').fill(name)
  await page.getByLabel(/ملف المسجد/).selectOption({ index: 1 })
  await page.getByRole('button', { name: 'حفظ المشروع' }).click()
  await expect(page.locator('.ph-page')).toBeVisible()
  await expect(page.getByText(name)).toBeVisible()

  await page.getByRole('button', { name: /إدارة بيانات المشروع وفريق الإشراف/ }).click()
  await page.getByRole('button', { name: 'تعديل بيانات المشروع' }).click()
  await page.getByLabel('حالة المشروع').selectOption('active')
  await page.getByRole('button', { name: 'حفظ التعديلات' }).click()
  await expect(page.locator('.ph-page')).toBeVisible()
  await page.reload()
  await expect(page.getByText(name)).toBeVisible()
  await page.getByRole('button', { name: /إدارة بيانات المشروع وفريق الإشراف/ }).click()
  await expect(page.getByRole('button', { name: 'تعديل بيانات المشروع' })).toBeVisible()

  // Verify Quick Project Switcher inside RTL Sidebar switches cleanly to another project in 1 click
  await openSidebarIfMobile(page)
  const switcher = page.locator('aside.app-sidebar').getByLabel('التبديل السريع بين المشاريع')
  await expect(switcher).toBeVisible()
  const ownProjectId = process.env.E2E_OWN_PROJECT!
  await switcher.selectOption(ownProjectId)
  await expect(page).toHaveURL(new RegExp(`/projects/${ownProjectId}`))

  await logout(page)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible()
})

test('both supervisors open one shared project linked to their own file', async ({ page }, info) => {
  const name = 'مشروع مشترك ' + info.project.name
  await page.goto('/')
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)
  await page.getByRole('main').getByRole('link', { name: /مشروع جديد/ }).click()
  await page.getByLabel('اسم المشروع').fill(name)
  await page.getByRole('group', { name: 'طبيعة المشروع' }).getByRole('button', { name: 'مشترك' }).click()
  await page.getByRole('checkbox', { name: 'المشرف الثاني' }).check()
  await page.getByLabel('ملف المسجد · المشرف الأول').selectOption({ index: 1 })
  await page.getByLabel('ملف المسجد · المشرف الثاني').selectOption({ index: 1 })
  await page.getByRole('button', { name: 'حفظ المشروع' }).click()
  await expect(page.getByText(name)).toBeVisible()
  const detail = page.url()
  await logout(page)
  await login(page, 'supervisor2', process.env.E2E_PARTNER_PASSWORD!)
  await page.getByRole('button', { name: /إدارة بيانات المشروع وفريق الإشراف/ }).click()
  await expect(page.getByRole('button', { name: 'تعديل بيانات المشروع' })).toBeVisible()
  await page.locator('.portal-breadcrumb').getByRole('link', { name: 'المشاريع' }).click()
  await page.getByRole('searchbox', { name: 'بحث سريع في المشاريع' }).fill(name)
  await expect(projectItems(page)).toHaveCount(1)
  await page.getByRole('link', { name: /فتح مشروع/ }).click()
  expect(new URL(page.url()).pathname).toBe(new URL(detail).pathname)
})

test('canceling or navigating back from Create Project returns cleanly to projects list without white screen', async ({ page }) => {
  const pageErrors: string[] = []
  page.on('pageerror', (err) => pageErrors.push(err.message))

  await page.goto('/')
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)
  await expect(projectItems(page).first()).toBeVisible()

  // 1. Open Create Project and click in-page "تراجع"
  await page.getByRole('main').getByRole('link', { name: /مشروع جديد/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'إنشاء مشروع جديد' })).toBeVisible()
  await expect(page.getByText(/التفاصيل الإضافية/)).toHaveCount(0)
  await page.getByRole('button', { name: /تراجع/ }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'المشاريع الميدانية' })).toBeVisible()
  await expect(projectItems(page).first()).toBeVisible()

  // 2. Open Create Project again and press browser Back button
  await page.getByRole('main').getByRole('link', { name: /مشروع جديد/ }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'إنشاء مشروع جديد' })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1, name: 'المشاريع الميدانية' })).toBeVisible()
  await expect(projectItems(page).first()).toBeVisible()

  expect(pageErrors).toEqual([])
})

test('shows retry after a failed project read and restores the project list', async ({ page }) => {
  await page.goto('/')
  await page.route('**/api/projects', route => route.fulfill({ status: 503, json: { message: 'تعذّر تحميل المشاريع' } }), { times: 1 })
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)
  await expect(page.getByRole('alert')).toContainText('تعذّر تحميل المشاريع')
  await page.getByRole('button', { name: 'إعادة المحاولة' }).click()
  await expect(projectItems(page).first()).toBeVisible()
})
