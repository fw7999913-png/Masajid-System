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

test('standalone calculator saves to project, manages measurements, slide-over drawers, estimated/actual/unknown costs and comparison', async ({ page }, info) => {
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
  const main = page.getByRole('main')
  const quantitiesLink = main.getByRole('link', { name: /المقاسات والكميات/ }).first()
  const costsLink = main.getByRole('link', { name: /التكاليف/ }).first()
  const calcShortcut = main.getByRole('link', { name: /الحاسبة الهندسية/ }).first()
  await expect(quantitiesLink).toBeVisible()
  await expect(costsLink).toBeVisible()
  await expect(calcShortcut).toBeVisible()
  expect((await quantitiesLink.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect((await costsLink.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect((await calcShortcut.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Open standalone engineering calculator via RTL Sidebar.
  await openSidebarIfMobile(page)
  await page.locator('aside.app-sidebar').getByRole('link', { name: 'الحاسبة الهندسية' }).click()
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

  // Navigate to Quantities page and confirm saved measurement & quantity item, then add a direct quantity item via SlideOverDrawer.
  await page.getByRole('link', { name: 'فتح المقاسات والكميات' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'المقاسات وحصر الكميات' })).toBeVisible()
  await expect(page.getByRole('article', { name: `دهان جدران القاعة ${tag}` }).first()).toContainText('66 م²')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Add a direct quantity item via Slide-over Drawer for an unpriced cost check later.
  await page.getByRole('button', { name: '+ بند كمية مباشر' }).first().click()
  const directDrawer = page.getByRole('dialog', { name: 'إضافة بند كمية مباشر' })
  await expect(directDrawer).toBeVisible()
  await directDrawer.getByLabel('وصف بند الحصر').fill(`توريد لمبات ${tag}`)
  await directDrawer.getByRole('combobox', { name: 'الوحدة', exact: true }).selectOption('item')
  await directDrawer.getByLabel(/الكمية \(اتركها فارغة/).fill('10')
  await directDrawer.getByRole('button', { name: 'حفظ بند الكمية' }).click()
  await expect(page.getByRole('article', { name: `توريد لمبات ${tag}` })).toContainText('10 وحدة')

  // Navigate to Costs & Comparison page.
  await page.getByRole('main').getByRole('link', { name: 'التكاليف والمقارنة' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'التكاليف التقديرية والفعلية والمقارنة' })).toBeVisible()
  await expect(page.locator('.cost-card--estimated')).toContainText('1,650 SAR')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Add actual cost (direct amount = 1,500 SAR) for paint item via Slide-over Drawer => 150 SAR saving!
  await page.getByRole('button', { name: 'إضافة بند تكلفة' }).first().click()
  const addCostDrawer = page.getByRole('dialog', { name: 'إضافة بند تكلفة' })
  await expect(addCostDrawer).toBeVisible()
  const qtySelect = addCostDrawer.getByLabel('بند الحصر / الكمية')
  const paintVal = await qtySelect.locator('option', { hasText: `دهان جدران القاعة ${tag}` }).first().getAttribute('value')
  expect(paintVal).toBeTruthy()
  await qtySelect.selectOption(paintVal!)
  await addCostDrawer.getByLabel('نوع التكلفة').selectOption('actual')
  await addCostDrawer.getByLabel('طريقة التسعير').selectOption('direct')
  await addCostDrawer.getByLabel(/المبلغ المباشر/).fill('1500')
  await addCostDrawer.getByLabel('حالة التحقق').selectOption('verified')
  await addCostDrawer.getByRole('button', { name: 'حفظ بند التكلفة' }).click()

  await expect(page.locator('.cost-card--actual')).toContainText('1,500 SAR')
  await expect(page.locator('.cost-card--variance')).toContainText('وفر عن التقديري')
  await expect(page.locator('.cost-card--variance')).toContainText('150 SAR')

  // Add an unpriced (NULL / "لم يُحدد") estimated cost for the lamps item via Slide-over Drawer.
  await page.getByRole('button', { name: 'إضافة بند تكلفة' }).first().click()
  const addCostDrawer2 = page.getByRole('dialog', { name: 'إضافة بند تكلفة' })
  await expect(addCostDrawer2).toBeVisible()
  const qtySelect2 = addCostDrawer2.getByLabel('بند الحصر / الكمية')
  const lampsVal = await qtySelect2.locator('option', { hasText: `توريد لمبات ${tag}` }).first().getAttribute('value')
  expect(lampsVal).toBeTruthy()
  await qtySelect2.selectOption(lampsVal!)
  await addCostDrawer2.getByLabel('نوع التكلفة').selectOption('estimated')
  await addCostDrawer2.getByLabel('طريقة التسعير').selectOption('unit')
  await addCostDrawer2.getByRole('textbox', { name: /سعر الوحدة/ }).fill('')
  await addCostDrawer2.getByRole('button', { name: 'حفظ بند التكلفة' }).click()

  // Estimated total must become "غير مكتمل (لم يُحدد)" — never silently treated as 0!
  await expect(page.locator('.cost-card--estimated')).toContainText('غير مكتمل (لم يُحدد)')
  await expect(page.locator('.cost-card--estimated')).toContainText('1,650')
  await expect(page.locator('.cost-card--variance')).toContainText('مقارنة غير مكتملة (توجد بنود غير مسعّرة)')

  // Now price the unpriced lamps estimated cost via Edit Slide-over Drawer (unitPrice = 20 => 10 * 20 = 200 SAR; total estimated = 1,850 SAR; saving = 350 SAR).
  const lampsCard = page.getByRole('article', { name: `تقديرية — توريد لمبات ${tag}` })
  await expect(lampsCard).toContainText('لم يُحدد')
  await lampsCard.getByRole('button', { name: 'تعديل' }).click()
  const editDrawer = page.getByRole('dialog', { name: 'تعديل بند التكلفة' })
  await expect(editDrawer).toBeVisible()
  await editDrawer.getByLabel(/القيمة/).fill('20')
  await editDrawer.getByRole('button', { name: 'حفظ التعديل' }).click()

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
  await expect(page.getByText(/وضع القراءة فقط — بإشراف/)).toBeVisible()
  await expect(page.getByRole('button', { name: /إضافة مقاس ميداني/ })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  await page.getByRole('main').getByRole('link', { name: 'التكاليف والمقارنة' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'التكاليف التقديرية والفعلية والمقارنة' })).toBeVisible()
  await expect(page.getByText(/وضع القراءة فقط — بإشراف/)).toBeVisible()
  await expect(page.getByRole('button', { name: /إضافة بند تكلفة/ })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
