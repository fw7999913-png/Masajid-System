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

test('project mini-dashboard, daily follow-up unsaved guard, live save badge, immediate photos before save, multiple items, upload retry, and visits log', async ({ page }, info) => {
  const projectId = process.env.E2E_OWN_PROJECT!
  const tag = info.project.name
  await page.goto(`/projects/${projectId}`)
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)

  // Verify Round 2 Project Home Live Mini-Dashboard: phase stepper + 4 real KPI cards + single green primary CTA + collapsed Records & Archive.
  await expect(page.locator('.phase-stepper')).toBeVisible()
  await expect(page.locator('.project-kpi-card')).toHaveCount(4)
  const dailyShortcut = page.getByRole('main').getByRole('link', { name: /متابعة يومية/ }).first()
  await expect(dailyShortcut).toBeVisible()
  expect((await dailyShortcut.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await expect(page.getByText('أقسام قادمة (غير متاحة في هذه المرحلة):')).toHaveCount(0)
  const recordsToggle = page.getByRole('main').getByRole('button', { name: /السجلات والأرشيف/ })
  await expect(recordsToggle).toHaveAttribute('aria-expanded', 'false')
  await recordsToggle.click()
  await expect(recordsToggle).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('main').getByRole('link', { name: /سجل الزيارات/ })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Open Daily Follow-up, verify breadcrumbs + 4-item summary + char counter + live save badge + immediate photo selection BEFORE save!
  await dailyShortcut.click()
  await expect(page.getByRole('navigation', { name: 'مسار التنقل' })).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: 'استمارة المتابعة اليومية' })).toBeVisible()
  await expect(page.getByText('مسودة محلية', { exact: true })).toBeVisible()
  await expect(page.getByText('0 / 500')).toBeVisible()

  const draftAction = `توريد مواد كهربائية ${tag}`
  await page.getByLabel(/تاريخ ووقت الزيارة/).fill('2026-12-09T09:30')
  await page.getByLabel(/الأعمال التي تمت متابعتها/).fill(`بند أولي قبل الحفظ ${tag}`)
  await page.getByLabel(/الأعمال المطلوبة للمتابعة القادمة/).fill(draftAction)
  await page.getByLabel(/ملاحظات عامة للزيارة/).fill(`ملاحظة زيارة ${tag}`)

  // Live Save Badge must switch to amber "تعديلات غير محفوظة" immediately!
  await expect(page.getByText('تعديلات غير محفوظة', { exact: true })).toBeVisible()

  // Verify Unsaved-Changes Guard intercepts internal SPA navigation while dirty!
  await page.getByRole('main').getByRole('link', { name: 'سجل الزيارات' }).click()
  await expect(page.getByRole('dialog', { name: 'توجد تعديلات غير محفوظة' })).toBeVisible()
  await page.getByRole('button', { name: 'البقاء في الصفحة' }).click()
  await expect(page.getByRole('dialog', { name: 'توجد تعديلات غير محفوظة' })).toHaveCount(0)
  await expect(page.getByLabel(/الأعمال المطلوبة للمتابعة القادمة/)).toHaveValue(draftAction)

  // Reload recovers localStorage draft cleanly (accept native beforeunload dialog)
  page.once('dialog', (dialog) => dialog.accept())
  await page.reload()
  await expect(page.getByLabel(/الأعمال المطلوبة للمتابعة القادمة/)).toHaveValue(draftAction)

  // Attach a photo IMMEDIATELY before saving (no forced save-before-photo!), verify thumbnail preview, then save in one step.
  await page.locator('.pending-photo-picker input[type="file"][multiple]').first().setInputFiles({
    name: 'before-save.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  })
  await expect(page.locator('.pending-thumb-card')).toHaveCount(1)

  await page.getByRole('button', { name: 'حفظ المتابعة اليومية' }).click()
  await expect(page.getByText(/تم الحفظ — \d{2}:\d{2}|محفوظ في النظام/)).toBeVisible()
  await expect(page.getByText(/بتوقيت السعودية/).first()).toBeVisible()
  await expect(page.getByRole('article', { name: `بند أولي قبل الحفظ ${tag}` }).locator('.photo-thumb-btn')).toHaveCount(1)

  // Add Item 1 and Item 2 inside the same visit.
  const item1Text = `فحص إنارة القاعة ${tag}`
  const item2Text = `متابعة أعمال المواضي ${tag}`

  await page.getByLabel('الأعمال التي تمت متابعتها').fill(item1Text)
  await page.getByLabel(/موقع العمل داخل المسجد/).fill('قاعة الصلاة')
  await page.getByRole('button', { name: 'إضافة البند للمتابعة' }).click()
  await expect(page.getByRole('article', { name: item1Text })).toBeVisible()

  await page.getByLabel('الأعمال التي تمت متابعتها').fill(item2Text)
  await page.getByLabel(/موقع العمل داخل المسجد/).fill('المواضي')
  await page.getByRole('button', { name: 'إضافة البند للمتابعة' }).click()
  await expect(page.getByRole('article', { name: item2Text })).toBeVisible()

  // Upload 2 photos to Item 1 (with first attempt failing once to verify retry preserves data).
  let failedOnce = false
  await page.route('**/api/projects/*/attachments?*', async (route) => {
    if (!failedOnce) {
      failedOnce = true
      await route.fulfill({ status: 503, json: { message: 'انقطاع مؤقت أثناء الرفع' } })
      return
    }
    await route.continue()
  })

  const item1Card = page.getByRole('article', { name: item1Text })
  const item2Card = page.getByRole('article', { name: item2Text })

  await item1Card.locator('input[type="file"][multiple]').setInputFiles({
    name: 'lighting-1.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  })
  await expect(item1Card.getByRole('alert')).toContainText('انقطاع مؤقت أثناء الرفع')
  await item1Card.getByRole('button', { name: 'إعادة المحاولة' }).click()
  await expect(item1Card.locator('.photo-thumb-btn')).toHaveCount(1)

  await item1Card.locator('input[type="file"][multiple]').setInputFiles({
    name: 'lighting-2.jpg',
    mimeType: 'image/jpeg',
    buffer: TINY_JPEG,
  })
  await expect(item1Card.locator('.photo-thumb-btn')).toHaveCount(2)

  // Upload 1 photo to Item 2 and confirm strict per-item isolation.
  await item2Card.locator('input[type="file"][multiple]').setInputFiles({
    name: 'wudu-1.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  })
  await expect(item2Card.locator('.photo-thumb-btn')).toHaveCount(1)
  await expect(item1Card.locator('.photo-thumb-btn')).toHaveCount(2)

  // Open full-size lightbox preview and archive one photo on Item 2.
  await item2Card.locator('.photo-thumb-btn').first().click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('button', { name: 'إزالة الصورة (أرشفة)' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(item2Card.locator('.photo-thumb-btn')).toHaveCount(0)

  // Verify no horizontal overflow on mobile or desktop and check Visits Log.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.getByRole('main').getByRole('link', { name: 'سجل الزيارات' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('سجل الزيارات الميدانية')
  await expect(page.getByText(draftAction)).toBeVisible()
})

test('quick observation shortcut works and read-only supervisor cannot edit other project field records', async ({ page }, info) => {
  const sharedProjectId = process.env.E2E_SHARED_PROJECT!
  const readonlyProjectId = process.env.E2E_READONLY_PROJECT!
  const obsText = `ملاحظة سريعة ${info.project.name}`

  await page.goto(`/projects/${sharedProjectId}/observations?new=1`)
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)

  await page.getByLabel('نص الملاحظة').fill(obsText)
  await page.getByLabel(/الموقع داخل المسجد/).fill('المدخل الرئيسي')
  await page.getByRole('button', { name: 'حفظ الملاحظة' }).click()

  const card = page.getByRole('article', { name: obsText })
  await expect(card).toBeVisible()
  await expect(card).toContainText('المشرف الأول')

  // Edit observation status inline.
  await card.getByRole('button', { name: 'تعديل البند' }).click()
  await card.getByLabel('حالة الأعمال').selectOption('resolved')
  await card.getByRole('button', { name: 'حفظ التعديل' }).click()
  await expect(card).toContainText('منجز')

  // Open another supervisor's project in read-only mode: calm ReadOnlyBanner visible, zero write controls.
  await page.goto(`/projects/${readonlyProjectId}/daily-followup`)
  await expect(page.getByText(/وضع القراءة فقط — بإشراف/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'حفظ المتابعة اليومية' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
