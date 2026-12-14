import { expect, test, type Page } from '@playwright/test'

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
)
const TINY_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9])

async function login(page: Page, name: string, password: string) {
  await page.getByLabel('اسم الدخول').fill(name)
  await page.getByLabel('كلمة المرور').fill(password)
  await page.getByRole('button', { name: 'دخول', exact: true }).click()
}

test('41 engineering forms stage tabs, most-used strip, status badges, repeatable context, per-field photos, and section hiding without data loss', async ({ page }, info) => {
  const tag = info.project.name
  const projectName = `مشروع الاستمارات ${tag}`

  // Create a fresh project so catalog customizations & submissions are isolated per viewport run.
  await page.goto('/projects/new')
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)
  await page.getByLabel('اسم المشروع').fill(projectName)
  await page.getByLabel(/ملف المسجد/).selectOption({ index: 1 })
  await page.getByRole('button', { name: 'حفظ المشروع' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(projectName)

  // Verify Engineering Forms shortcut has >=44px touch target and zero horizontal overflow.
  const formsShortcut = page.getByRole('main').getByRole('link', { name: /استمارة جديدة|الاستمارات الهندسية/ }).first()
  await expect(formsShortcut).toBeVisible()
  expect((await formsShortcut.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Open Engineering Forms catalog (41 templates) with stage tabs + Most Used strip + status badges.
  await formsShortcut.click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('الاستمارات الهندسية')
  await expect(page.getByRole('tablist', { name: 'تصفية حسب المرحلة الإنشائية' })).toBeVisible()
  await expect(page.getByText('الأكثر استخدامًا في هذا المشروع')).toBeVisible()
  await expect(page.locator('.form-template-card')).toHaveCount(41)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Test stage tab filtering and return to "الكل (41)"
  await page.getByRole('tab', { name: /التأسيسات والعزل/ }).click()
  const mepCount = await page.locator('.form-template-card').count()
  expect(mepCount).toBeGreaterThan(0)
  expect(mepCount).toBeLessThan(41)
  await page.getByRole('tab', { name: /^الكل/ }).click()
  await expect(page.locator('.form-template-card')).toHaveCount(41)

  // Test Arabic normalized search (الاعمال الصحيه -> F16 الأعمال الصحية) and status badge ("لم تُعبّأ").
  await page.getByRole('searchbox', { name: 'ابحث في الاستمارات الهندسية' }).fill('الاعمال الصحيه')
  await expect(page.locator('.form-template-card')).toHaveCount(1)
  const f16Card = page.getByRole('article', { name: 'F16 — الأعمال الصحية' })
  await expect(f16Card).toBeVisible()
  await expect(f16Card).toContainText('لم تُعبّأ')

  // Open new F16 form, fill title + context 1, add repeatable context 2, and save.
  await f16Card.getByRole('link', { name: 'تعبئة استمارة جديدة' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('الأعمال الصحية')
  await expect(page.getByText('مسودة محلية', { exact: true })).toBeVisible()

  await page.getByLabel(/عنوان \/ نطاق الاستمارة/).fill(`فحص السباكة ${tag}`)
  await expect(page.getByText('تعديلات غير محفوظة', { exact: true })).toBeVisible()
  const wc1Card = page.getByRole('article', { name: /دورة مياه 1/ })
  await wc1Card
    .locator('[data-field-key="supply_pipes_ppr"]')
    .getByRole('button', { name: 'منفذ ومطابق' })
    .click()

  // Add second repeatable context ("دورة مياه 2").
  await page.getByPlaceholder(/مثال: دورة المياه/).fill('دورة مياه 2')
  await page.getByRole('button', { name: /إضافة .* جديد/ }).click()
  const wc2Card = page.getByRole('article', { name: /دورة مياه 2/ })
  await expect(wc2Card).toBeVisible()
  await wc2Card
    .locator('[data-field-key="supply_pipes_ppr"]')
    .getByRole('button', { name: 'يحتاج معالجة' })
    .click()

  // Save submission and continue with per-field photo attachments.
  await page.getByRole('button', { name: /^حفظ الاستمارة/ }).click()
  await expect(page).toHaveURL(/\/forms\/submissions\//)
  await expect(page.getByText(/تم الحفظ — \d{2}:\d{2}|محفوظ في النظام/)).toBeVisible()

  // Upload a photo strictly to wc_1 supply_pipes_ppr and a photo strictly to the added 2nd context (دورة مياه 2).
  const wc1Field = page.getByRole('article', { name: /دورة مياه 1/ }).locator('[data-field-key="supply_pipes_ppr"]')
  const wc2Field = page.getByRole('article', { name: /دورة مياه 2/ }).locator('[data-field-key="supply_pipes_ppr"]')

  await wc1Field.locator('input[type="file"][multiple]').setInputFiles({
    name: 'wc1-pipe.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  })
  await expect(wc1Field.locator('.photo-thumb-btn')).toHaveCount(1)
  await expect(wc2Field.locator('.photo-thumb-btn')).toHaveCount(0)

  await wc2Field.locator('input[type="file"][multiple]').setInputFiles({
    name: 'wc2-pipe.jpg',
    mimeType: 'image/jpeg',
    buffer: TINY_JPEG,
  })
  await expect(wc2Field.locator('.photo-thumb-btn')).toHaveCount(1)
  await expect(wc1Field.locator('.photo-thumb-btn')).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Customize project: hide plumbing_zones section (which has saved data!) and confirm zero data loss.
  await page.getByRole('button', { name: 'تخصيص الأقسام والحقول للمشروع' }).click()
  const custForm = page.getByRole('form', { name: 'تخصيص الاستمارة على مستوى المشروع' })
  await custForm.getByRole('checkbox', { name: /التغذية والصرف والتركيبات/ }).uncheck()
  await custForm.getByRole('button', { name: 'حفظ تخصيص المشروع' }).click()

  // Banner confirms hidden section still holds saved data and lets supervisor reveal it.
  const hiddenBanner = page.getByRole('region', { name: 'بيانات محفوظة في أقسام مخفية' })
  await expect(hiddenBanner).toBeVisible()
  await hiddenBanner.getByRole('button', { name: 'عرض البيانات المخفية' }).click()
  await expect(page.getByRole('article', { name: /دورة مياه 2/ })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('read-only supervisor views another supervisor project engineering forms without write or customization controls', async ({ page }) => {
  const readonlyProjectId = process.env.E2E_READONLY_PROJECT!

  await page.goto(`/projects/${readonlyProjectId}/forms`)
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)

  await expect(page.getByRole('heading', { level: 1 })).toContainText('الاستمارات الهندسية')
  await expect(page.getByText(/وضع القراءة فقط — بإشراف/)).toBeVisible()
  await expect(page.locator('.form-template-card')).toHaveCount(41)
  await expect(page.getByRole('link', { name: 'تعبئة استمارة جديدة' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'إخفاء' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
