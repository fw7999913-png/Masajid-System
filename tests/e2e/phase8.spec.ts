import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'

const SAMPLE_PNG = readFileSync(path.resolve('src/assets/association-logo.png'))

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

test('Phase 8 UX: Account signature, Daily Follow-Up (no mark-all), Observation defect resolution with before/after photo, WhatsApp copy, and archive.zip', async ({ page }, info) => {
  test.setTimeout(60_000)
  const projectId = process.env.E2E_OWN_PROJECT!
  await page.goto(`/projects/${projectId}/daily-followup`)
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)

  // 1. Verify Daily Follow-Up has strictly NO "تحديد الكل: مطابق" button!
  await expect(page.getByRole('tab', { name: 'زيارة ميدانية جديدة' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'تحديد الكل: مطابق' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // 2. Upload personal saved signature on /account via RTL Sidebar
  await openSidebarIfMobile(page)
  await page.locator('aside.app-sidebar').getByRole('link', { name: 'إعداداتي' }).click()
  await expect(page.getByRole('heading', { level: 1, name: /توقيعي المحفوظ/ })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.locator('input[type="file"]').setInputFiles({
    name: 'supervisor-signature.png',
    mimeType: 'image/png',
    buffer: SAMPLE_PNG,
  })
  await expect(page.getByAltText('توقيعي المحفوظ')).toBeVisible()

  // 3. Create an open observation with a photo so it flows into Open Defects
  const defectTitle = `عيب اختبار المرحلة الثامنة ${info.project.name}`
  await page.goto(`/projects/${projectId}/observations?new=1`)
  await page.getByLabel('نص الملاحظة').fill(defectTitle)
  await page.getByLabel(/الموقع داخل المسجد/).fill('القاعة')
  await page.getByRole('button', { name: 'حفظ الملاحظة' }).click()
  await expect(page.getByRole('article', { name: defectTitle })).toBeVisible()

  // 4. Open Defects page: verify aggregated open item, WhatsApp copy, resolve with AFTER photo, before/after!
  await page.goto(`/projects/${projectId}/defects`)
  await expect(page.getByRole('heading', { name: 'العيوب والملاحظات المفتوحة' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await expect(page.getByText(defectTitle).first()).toBeVisible()

  await page.getByRole('button', { name: 'نسخ للواتساب' }).click()
  await expect(page.getByText('تم نسخ الملخص للواتساب')).toBeVisible()

  await page.getByRole('button', { name: 'تمت المعالجة' }).first().click()
  await page.getByLabel(/ملاحظة الإصلاح/).fill('تمت المعالجة الميدانية')
  await page.getByLabel(/صورة «بعد الإصلاح»/).setInputFiles({
    name: 'defect-after.png',
    mimeType: 'image/png',
    buffer: SAMPLE_PNG,
  })
  await page.getByRole('button', { name: 'تأكيد إغلاق العيب' }).click()
  await expect(page.getByText('تم تسجيل معالجة العيب بنجاح.')).toBeVisible()

  // 5. Archive & Sync page: check layout, no overflow, and download valid archive.zip!
  await page.goto(`/projects/${projectId}/archive`)
  await expect(page.getByRole('heading', { name: 'الأرشفة والمزامنة مع الكمبيوتر' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  const [zipDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'تنزيل أرشيف المشروع الكامل (ZIP)' }).click(),
  ])
  const zipPath = await zipDownload.path()
  expect(zipPath).toBeTruthy()
  const zipBytes = readFileSync(zipPath!)
  expect(zipBytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true)
})
