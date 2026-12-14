import { expect, test, type Page } from '@playwright/test'

const origin = process.env.E2E_ORIGIN ?? ''
const supPassword = process.env.E2E_PASSWORD ?? ''
const adminLogin = process.env.E2E_ADMIN_LOGIN ?? 'admin1'
const adminPassword = process.env.E2E_ADMIN_PASSWORD ?? ''

async function loginAs(page: Page, login: string, password: string) {
  await page.goto(origin + '/')
  await page.getByLabel('اسم الدخول').fill(login)
  await page.getByLabel('كلمة المرور').fill(password)
  await page.getByRole('button', { name: 'دخول' }).click()
  await expect(page.locator('header nav[aria-label="التنقل الرئيسي"]')).toBeVisible({ timeout: 15_000 })
}

async function openNavDrawerIfMobile(page: Page) {
  const mobileToggle = page.getByRole('button', { name: 'القائمة' })
  if (await mobileToggle.isVisible()) {
    const expanded = await mobileToggle.getAttribute('aria-expanded')
    if (expanded !== 'true') await mobileToggle.click()
  }
}

async function logout(page: Page) {
  await openNavDrawerIfMobile(page)
  await page.locator('header .nav-trigger--account').click()
  await page.getByRole('menuitem', { name: 'تسجيل الخروج' }).click()
}

async function assertNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
  expect(overflow).toBe(false)
}

test.describe('Phase 9 + UX Overhaul: Account finger-signature, password change, and tabbed Admin dashboard', () => {
  test.setTimeout(60_000)

  test('regular supervisor can draw personal signature and change password in /account, and is blocked from /admin', async ({ page }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile')
    const p9Login = isMobile ? (process.env.E2E_P9_MOBILE_LOGIN ?? 'p9mobile') : (process.env.E2E_P9_DESKTOP_LOGIN ?? 'p9desktop')
    const p9Password = isMobile ? (process.env.E2E_P9_MOBILE_PASSWORD ?? '') : (process.env.E2E_P9_DESKTOP_PASSWORD ?? '')

    await page.setViewportSize(isMobile ? { width: 360, height: 800 } : { width: 1440, height: 1000 })
    await loginAs(page, p9Login, p9Password)

    // Regular supervisor must NOT see Admin menu
    await expect(page.locator('header').getByRole('button', { name: /الإدارة/ })).toHaveCount(0)

    // Visiting /admin directly shows access denied message
    await page.goto(origin + '/admin')
    await expect(page.getByRole('heading', { name: 'صلاحية غير متاحة' })).toBeVisible()
    await assertNoHorizontalOverflow(page)

    // Open /account
    await page.goto(origin + '/account')
    await expect(page.getByRole('heading', { level: 1, name: /توقيعي المحفوظ/ })).toBeVisible()
    await assertNoHorizontalOverflow(page)

    // Draw personal signature by finger/pointer and save
    await page.getByRole('button', { name: 'رسم التوقيع بالإصبع وحفظه' }).click()
    const canvas = page.getByLabel('مساحة رسم التوقيع')
    await expect(canvas).toBeVisible()
    const box = await canvas.boundingBox()
    expect(box).toBeTruthy()
    await page.mouse.move(box!.x + 40, box!.y + 60)
    await page.mouse.down()
    await page.mouse.move(box!.x + 180, box!.y + 90)
    await page.mouse.move(box!.x + 240, box!.y + 50)
    await page.mouse.up()
    await page.getByRole('button', { name: 'حفظ توقيعي الشخصي' }).click()

    await expect(page.getByText('تم حفظ توقيعك بنجاح')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByAltText('توقيعي المحفوظ')).toBeVisible()

    // Change password and verify new password works on fresh login
    const nextPassword = 'NewPhase9Password2026!'
    await page.getByLabel('كلمة المرور الحالية').fill(p9Password)
    await page.getByLabel('كلمة المرور الجديدة', { exact: true }).fill(nextPassword)
    await page.getByLabel('تأكيد كلمة المرور الجديدة').fill(nextPassword)
    await page.getByRole('button', { name: 'تحديث كلمة المرور' }).click()
    await expect(page.getByText('تم تغيير كلمة المرور بنجاح')).toBeVisible({ timeout: 10_000 })

    // Logout and verify new password logs in cleanly
    await logout(page)
    await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible()
    await loginAs(page, p9Login, nextPassword)
  })

  test('system_admin accesses tabbed /admin on desktop and mobile, manages users & projects, views status & audit logs', async ({ page }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile')
    const createdLogin = isMobile ? 'e2e.mob.sup' : 'e2e.desk.sup'
    const createdName = isMobile ? 'مشرف جوال من اللوحة' : 'مشرف مكتب من اللوحة'

    await page.setViewportSize({ width: 1440, height: 1000 })
    await loginAs(page, adminLogin, adminPassword)

    // Verify Projects view switcher (بطاقات | جدول مضغوط) on home page
    await page.getByRole('tab', { name: /جميع المشاريع/ }).click()
    await page.getByRole('button', { name: 'جدول مضغوط' }).click()
    await expect(page.locator('.projects-table')).toBeVisible()
    await page.getByRole('button', { name: 'بطاقات' }).click()

    // Admin sees header dropdown "الإدارة" and opens /admin
    await page.locator('header').getByRole('button', { name: /الإدارة/ }).click()
    await page.getByRole('menuitem', { name: 'لوحة المدير — المستخدمون' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'لوحة المدير وحالة النظام' })).toBeVisible()
    await assertNoHorizontalOverflow(page)

    // Tab 1: Create a new user from Admin dashboard
    await page.getByLabel('اسم الدخول (إنجليزي وأرقام)').fill(createdLogin)
    await page.getByLabel('الاسم الظاهر بالعربية').fill(createdName)
    await page.getByLabel('كلمة المرور المبدئية (10+ أحرف وأرقام)').fill('AdminCreated2026!')
    await page.getByRole('button', { name: 'إنشاء الحساب' }).click()
    await expect(page.getByText(createdName).first()).toBeVisible({ timeout: 10_000 })

    // Tab 2: Supervisor-to-Project Assignment
    await page.getByRole('tab', { name: /ربط المشرفين بالمشاريع/ }).click()
    await expect(page.getByRole('heading', { name: /ربط المشرفين بالمشاريع/ })).toBeVisible()

    // Tab 3: System Status & Backup
    await page.getByRole('tab', { name: /حالة النظام والنسخ الاحتياطي/ }).click()
    await expect(page.getByText('قاعدة البيانات متصلة')).toBeVisible()

    // Tab 4: Filter read-only audit log
    await page.getByRole('tab', { name: /سجل التدقيق/ }).click()
    await page.getByRole('button', { name: 'تصفية' }).click()
    await expect(page.locator('.audit-table tbody tr').first()).toBeVisible()

    // Switch to mobile 360x800 and verify clean layout with zero overflow
    await page.setViewportSize({ width: 360, height: 800 })
    await assertNoHorizontalOverflow(page)

    // Sanity check regular supervisor1 still cannot hit /api/admin/status
    await logout(page)
    await loginAs(page, 'supervisor1', supPassword)
    const forbiddenStatus = await page.evaluate(async () => {
      const r = await fetch('/api/admin/status')
      return r.status
    })
    expect(forbiddenStatus).toBe(403)
  })
})
