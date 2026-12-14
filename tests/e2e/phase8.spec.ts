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

test('Phase 8 UX: Mark All Done (only in forms, NOT daily follow-up), annotate photo, defects before/after, WhatsApp copy, signatures, and archive.zip', async ({ page }) => {
  test.setTimeout(60_000)
  const projectId = process.env.E2E_OWN_PROJECT!
  await page.goto(`/projects/${projectId}/daily-followup`)
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)

  // 1. Verify Daily Follow-Up has strictly NO "تحديد الكل: مطابق" button!
  await expect(page.getByRole('heading', { name: /المتابعة اليومية/, level: 1 })).toBeVisible()
  await expect(page.getByRole('button', { name: 'تحديد الكل: مطابق' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // 2. Upload personal saved signature & verify watermark toggle on /account via RTL Sidebar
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

  // 3. Engineering Form F01: Mark All Done + Undo + needs_fix + immediate photo BEFORE saving + annotation + saved & drawn signatures
  await page.goto(`/projects/${projectId}/forms`)
  await page.getByRole('searchbox', { name: 'ابحث في الاستمارات الهندسية' }).fill('F01')
  await page.getByRole('link', { name: 'تعبئة استمارة جديدة' }).first().click()

  const markAllBtn = page.getByRole('button', { name: 'تحديد الكل: مطابق' }).first()
  await expect(markAllBtn).toBeVisible()
  await markAllBtn.click()
  await expect(page.getByRole('button', { name: 'تراجع' }).first()).toBeVisible()
  await page.getByRole('button', { name: 'تراجع' }).first().click()
  await markAllBtn.click()

  // Mark one field as needs_fix so it flows automatically into Open Defects
  await page.locator('.form-context-card').first().getByRole('button', { name: 'يحتاج معالجة' }).first().click()

  // Attach photo to first field IMMEDIATELY before saving the form!
  await page.locator('.form-context-card .pending-photo-picker input[type="file"][multiple]').first().setInputFiles({
    name: 'defect-before.png',
    mimeType: 'image/png',
    buffer: SAMPLE_PNG,
  })
  await expect(page.locator('.form-context-card .pending-thumb-card')).toHaveCount(1)

  await page.getByLabel(/عنوان \/ نطاق الاستمارة/).fill('اختبار المرحلة الثامنة')
  await page.getByRole('button', { name: /حفظ الاستمارة/ }).click()
  await page.waitForURL(/\/forms\/submissions\//)

  // Photo was uploaded automatically during save — now annotate it quickly
  const annotateBtn = page.getByRole('button', { name: /تأشير/ }).first()
  await expect(annotateBtn).toBeVisible()
  await annotateBtn.click()
  await expect(page.getByRole('dialog', { name: /تأشير على الصورة/ })).toBeVisible()
  const annotCanvas = page.getByLabel('مساحة الرسم والتأشير')
  const box = (await annotCanvas.boundingBox())!
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.25)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.75)
  await page.mouse.up()
  await page.getByRole('button', { name: 'حفظ التأشير' }).click()
  await expect(page.getByRole('dialog', { name: /تأشير على الصورة/ })).toBeHidden()

  // Apply saved signature AND add drawn finger signature
  await page.getByRole('button', { name: 'اعتماد بتوقيعي المحفوظ' }).click()
  await expect(page.getByText(/تم اعتماد الاستمارة بتوقيعك المحفوظ/)).toBeVisible()

  await page.getByRole('button', { name: 'توقيع بالإصبع الآن' }).click()
  const sigCanvas = page.getByLabel('مساحة رسم التوقيع')
  const sigBox = (await sigCanvas.boundingBox())!
  await page.mouse.move(sigBox.x + 40, sigBox.y + 60)
  await page.mouse.down()
  await page.mouse.move(sigBox.x + 180, sigBox.y + 110)
  await page.mouse.up()
  await page.getByRole('button', { name: 'اعتماد وحفظ التوقيع' }).click()
  await expect(page.getByRole('dialog', { name: 'لوحة التوقيع بالإصبع' })).toBeHidden()

  // 4. Open Defects page: verify aggregated needs_fix item, WhatsApp copy, resolve with AFTER photo, before/after side-by-side!
  await page.goto(`/projects/${projectId}/defects`)
  await expect(page.getByRole('heading', { name: 'العيوب والملاحظات المفتوحة' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await expect(page.getByText('F01').first()).toBeVisible()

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
  await expect(page.getByText('قبل الإصلاح').first()).toBeVisible()
  await expect(page.getByText('بعد الإصلاح').first()).toBeVisible()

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
