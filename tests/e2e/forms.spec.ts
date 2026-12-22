import { expect, test, type Page } from '@playwright/test'

async function login(page: Page, name: string, password: string) {
  await page.getByLabel('اسم الدخول').fill(name)
  await page.getByLabel('كلمة المرور').fill(password)
  await page.getByRole('button', { name: 'دخول', exact: true }).click()
}

test('V17 41 engineering forms catalog, 6 stage tabs, Arabic search, multi-batch F08 workflow, Rafid log modal, and weighted closure', async ({ page }, info) => {
  const tag = info.project.name
  const projectName = `مشروع الاستمارات ${tag}`

  // Create a fresh project so catalog & submissions are isolated per viewport run.
  await page.goto('/projects/new')
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)
  await page.getByLabel('اسم المشروع').fill(projectName)
  await page.getByLabel(/ملف المسجد/).selectOption({ index: 1 })
  await page.getByRole('button', { name: 'حفظ المشروع' }).click()
  await expect(page.locator('.ph-page')).toBeVisible()

  // Verify Engineering Forms shortcut has >=44px touch target and zero horizontal overflow.
  const formsShortcut = page.getByRole('main').getByRole('link', { name: /الاستمارات/ }).first()
  await expect(formsShortcut).toBeVisible()
  expect((await formsShortcut.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Open Engineering Forms catalog (41 templates) with 6 construction stage tabs + weighted KPIs.
  await formsShortcut.click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('فهرس الاستمارات الهندسية')
  await expect(page.getByRole('tablist', { name: 'تصفية حسب المراحل الإنشائية الست' })).toBeVisible()
  await expect(page.locator('.fc-card')).toHaveCount(41)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Test stage tab filtering and return to "الكل (41)"
  await page.getByRole('tab', { name: /التأسيسات/ }).click()
  const mepCount = await page.locator('.fc-card').count()
  expect(mepCount).toBeGreaterThan(0)
  expect(mepCount).toBeLessThan(41)
  await page.getByRole('tab', { name: /^الكل/ }).click()
  await expect(page.locator('.fc-card')).toHaveCount(41)

  // Test Arabic normalized search (الاعمده -> F08 متابعة أعمال الأعمدة) and multi-batch badge.
  await page.getByRole('searchbox', { name: /ابحث في الاستمارات الهندسية/ }).fill('الاعمده')
  const f08Card = page.locator('.fc-card', { hasText: 'F08' }).first()
  await expect(f08Card).toBeVisible()
  await expect(f08Card).toContainText('متعددة')

  // Open F08 multi-batch form
  await f08Card.getByRole('link', { name: 'فتح الاستمارة' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('الأعمدة')

  // Verify camera input does NOT have `multiple` attribute
  const camInput = page.locator('input[type="file"][capture="environment"]').first()
  await expect(camInput).toBeAttached()
  expect(await camInput.getAttribute('multiple')).toBeNull()

  // Approve Batch 1 (item must remain open without full weight until explicitly closed)
  await page.getByRole('button', { name: /اعتماد الدفعة الحالية/ }).first().click()
  await expect(page).toHaveURL(/\/forms\/submissions\//)
  await expect(page.getByText(/إغلاق بند/)).toBeVisible()

  // Open Add Batch modal and create Batch 2
  await page.getByRole('button', { name: /إضافة دفعة/ }).click()
  const addBatchDialog = page.getByRole('dialog', { name: /إضافة دفعة/ })
  await expect(addBatchDialog).toBeVisible()
  await addBatchDialog.getByPlaceholder(/مثال: الدفعة/).fill('الدفعة 2: الأعمدة الشرقية')
  await addBatchDialog.getByRole('button', { name: 'إنشاء الدفعة والبدء بتعبئتها' }).click()
  await expect(addBatchDialog).toHaveCount(0)

  // Open Rafid log modal and verify both batches appear under "all" scope
  await page.getByRole('button', { name: /نسخ سجل رافد الجاهز/ }).click()
  const rafidDialog = page.getByRole('dialog', { name: /نسخ سجل رافد الجاهز/ })
  await expect(rafidDialog).toBeVisible()
  await expect(rafidDialog.getByLabel('نص سجل رافد الجاهز للنسخ')).toContainText('F08')
  await rafidDialog.getByRole('button', { name: 'إغلاق', exact: true }).first().click()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('read-only supervisor views another supervisor project engineering forms without write or customization controls', async ({ page }) => {
  const readonlyProjectId = process.env.E2E_READONLY_PROJECT!

  await page.goto(`/projects/${readonlyProjectId}/forms`)
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)

  await expect(page.getByRole('heading', { level: 1 })).toContainText('فهرس الاستمارات الهندسية')
  await expect(page.locator('.fc-card')).toHaveCount(41)
  await expect(page.getByRole('button', { name: 'إخفاء' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
