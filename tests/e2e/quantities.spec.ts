import { expect, test, type Page } from '@playwright/test'

async function login(page: Page, name: string, password: string) {
  await page.getByLabel('اسم الدخول').fill(name)
  await page.getByLabel('كلمة المرور').fill(password)
  await page.getByRole('button', { name: 'دخول', exact: true }).click()
}

test('standalone calculator saves to project, manages measurements, estimated/actual/unknown costs and comparison', async ({ page }, info) => {
  const tag = info.project.name
  const projectName = `مشروع مقاسات وتكاليف ${tag}`

  // Create a fresh project so financial totals are deterministic across mobile and desktop runs.
  await page.goto('/projects/new')
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)
  await page.getByLabel('اسم المشروع').fill(projectName)
  await page.getByLabel(/ملف المسجد/).selectOption({ index: 1 })
  await page.getByRole('button', { name: 'حفظ المشروع' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(projectName)

  // Verify Phase 5 shortcuts have >=44px touch targets and zero horizontal overflow.
  const quantitiesLink = page.getByRole('link', { name: /المقاسات والكميات/ })
  const costsLink = page.getByRole('link', { name: /التكاليف/ })
  const calcShortcut = page.getByRole('link', { name: /الحاسبة الهندسية/ }).first()
  await expect(quantitiesLink).toBeVisible()
  await expect(costsLink).toBeVisible()
  await expect(calcShortcut).toBeVisible()
  expect((await quantitiesLink.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect((await costsLink.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect((await calcShortcut.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Open standalone engineering calculator via top dropdown navigation.
  const mobileToggle = page.getByRole('button', { name: 'القائمة' })
  if (await mobileToggle.isVisible()) {
    await mobileToggle.click()
  }
  await page.locator('header').getByRole('button', { name: /الأدوات الهندسية/ }).click()
  await page.getByRole('menuitem', { name: 'الحاسبة الهندسية' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'الحاسبة الهندسية' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Compute wall paint area with openings deduction: (10 * 3.5 * 2) - (1 * 2 * 2) = 70 - 4 = 66 m2.
  // Unit price = 25 SAR => Estimated total = 1,650 SAR.
  await page.getByLabel('الطول (م)').fill('10')
  await page.getByLabel('العرض أو الارتفاع (م)').fill('3.5')
  await page.getByLabel(/العدد \/ التكرار/).fill('2')
  await page.getByLabel(/سعر الوحدة التقديري/).fill('25')
  await page.getByRole('button', { name: '+ إضافة فتحة (باب / نافذة)' }).click()
  await page.getByLabel('عرض الفتحة 1 (م)').fill('1')
  await page.getByLabel('ارتفاع الفتحة 1 (م)').fill('2')
  await page.locator('.opening-row').getByLabel('العدد').fill('2')

  const resultBox = page.getByRole('region', { name: 'نتيجة الحاسبة الهندسية' })
  await expect(resultBox).toContainText('66 م²')
  await expect(resultBox).toContainText('70 م²')
  await expect(resultBox).toContainText('4 م²')
  await expect(resultBox).toContainText('1,650 ريال')

  // Save result into our fresh project (panel auto-opens when navigating from an active project).
  const openSaveBtn = page.getByRole('button', { name: 'حفظ النتيجة في مشروع' })
  if (await openSaveBtn.isVisible()) {
    await openSaveBtn.click()
  }
  const projectSelect = page.getByLabel('المشروع المستهدف')
  const projectOptionValue = await projectSelect.locator('option', { hasText: projectName }).first().getAttribute('value')
  expect(projectOptionValue).toBeTruthy()
  await projectSelect.selectOption(projectOptionValue!)
  await page.getByLabel('وصف المقاس وبند الحصر').fill(`دهان جدران القاعة ${tag}`)
  await page.getByRole('button', { name: 'تأكيد الحفظ في المشروع' }).click()
  await expect(page.getByRole('status')).toContainText('تم حفظ المقاس وبند الكمية والتكلفة التقديرية')

  // Navigate to Quantities page and confirm saved measurement & quantity item, then add a direct quantity item.
  await page.getByRole('link', { name: 'فتح المقاسات والكميات' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'المقاسات وحصر الكميات' })).toBeVisible()
  await expect(page.getByRole('article', { name: `دهان جدران القاعة ${tag}` }).first()).toContainText('66 م²')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Add a direct quantity item for an unpriced cost check later.
  await page.getByRole('button', { name: '+ إضافة بند كمية مباشر' }).click()
  await page.getByLabel('وصف بند الحصر').fill(`توريد لمبات ${tag}`)
  await page.getByRole('combobox', { name: 'الوحدة', exact: true }).selectOption('item')
  await page.getByLabel(/الكمية \(اتركها فارغة/).fill('10')
  await page.getByRole('button', { name: 'حفظ بند الكمية' }).click()
  await expect(page.getByRole('article', { name: `توريد لمبات ${tag}` })).toContainText('10 وحدة')

  // Navigate to Costs & Comparison page.
  await page.getByRole('link', { name: 'التكاليف والمقارنة' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'التكاليف التقديرية والفعلية والمقارنة' })).toBeVisible()
  await expect(page.locator('.cost-card--estimated')).toContainText('1,650 SAR')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Add actual cost (direct amount = 1,500 SAR) for paint item => 150 SAR saving!
  const qtySelect = page.getByLabel('بند الحصر / الكمية')
  const paintVal = await qtySelect.locator('option', { hasText: `دهان جدران القاعة ${tag}` }).first().getAttribute('value')
  expect(paintVal).toBeTruthy()
  await qtySelect.selectOption(paintVal!)
  await page.getByLabel('نوع التكلفة').selectOption('actual')
  await page.getByLabel('طريقة التسعير').selectOption('direct')
  await page.getByLabel(/المبلغ المباشر/).fill('1500')
  await page.getByLabel('حالة التحقق').selectOption('verified')
  await page.getByRole('button', { name: 'حفظ بند التكلفة' }).click()

  await expect(page.locator('.cost-card--actual')).toContainText('1,500 SAR')
  await expect(page.locator('.cost-card--variance')).toContainText('وفر عن التقديري')
  await expect(page.locator('.cost-card--variance')).toContainText('150 SAR')

  // Add an unpriced (NULL / "لم يُحدد") estimated cost for the lamps item.
  const lampsVal = await qtySelect.locator('option', { hasText: `توريد لمبات ${tag}` }).first().getAttribute('value')
  expect(lampsVal).toBeTruthy()
  await qtySelect.selectOption(lampsVal!)
  await page.getByLabel('نوع التكلفة').selectOption('estimated')
  await page.getByLabel('طريقة التسعير').selectOption('unit')
  await page.getByRole('textbox', { name: /سعر الوحدة/ }).fill('')
  await page.getByRole('button', { name: 'حفظ بند التكلفة' }).click()

  // Estimated total must become "غير مكتمل (لم يُحدد)" — never silently treated as 0!
  await expect(page.locator('.cost-card--estimated')).toContainText('غير مكتمل (لم يُحدد)')
  await expect(page.locator('.cost-card--estimated')).toContainText('1,650')
  await expect(page.locator('.cost-card--variance')).toContainText('مقارنة غير مكتملة (توجد بنود غير مسعّرة)')

  // Now price the unpriced lamps estimated cost (unitPrice = 20 => 10 * 20 = 200 SAR; total estimated = 1,850 SAR; saving = 350 SAR).
  const lampsCard = page.getByRole('article', { name: `تقديرية — توريد لمبات ${tag}` })
  await expect(lampsCard).toContainText('لم يُحدد')
  await lampsCard.getByRole('button', { name: 'تعديل' }).click()
  await lampsCard.getByLabel(/القيمة/).fill('20')
  await lampsCard.getByRole('button', { name: 'حفظ' }).click()

  await expect(page.locator('.cost-card--estimated')).toContainText('1,850 SAR')
  await expect(page.locator('.cost-card--variance')).toContainText('وفر عن التقديري')
  await expect(page.locator('.cost-card--variance')).toContainText('350 SAR')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('read-only supervisor views another supervisor project quantities and costs without write controls', async ({ page }) => {
  const readonlyProjectId = process.env.E2E_READONLY_PROJECT!

  await page.goto(`/projects/${readonlyProjectId}/quantities`)
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)

  await expect(page.getByRole('heading', { level: 1, name: 'المقاسات وحصر الكميات' })).toBeVisible()
  await expect(page.getByText('للقراءة فقط', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'إضافة مقاس ميداني جديد' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  await page.getByRole('link', { name: 'التكاليف والمقارنة' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'التكاليف التقديرية والفعلية والمقارنة' })).toBeVisible()
  await expect(page.getByText('للقراءة فقط', { exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'إضافة بند تكلفة' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
