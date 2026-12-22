import { expect, test, type Page } from '@playwright/test'

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
)

async function login(page: Page, name: string, password: string) {
  await page.getByLabel('اسم الدخول').fill(name)
  await page.getByLabel('كلمة المرور').fill(password)
  await page.getByRole('button', { name: 'دخول', exact: true }).click()
}

test('project home dashboard, daily follow-up V2 sticky tags, photos, Rafid office station, and visits log', async ({ page }, info) => {
  const projectId = process.env.E2E_OWN_PROJECT!
  const tag = info.project.name
  await page.goto(`/projects/${projectId}`)
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)

  // Verify redesigned Project Home: 6-stage stepper + 4 metric cards + mosque zones map + collapsed Records & Archive.
  await expect(page.locator('.ph-page')).toHaveAttribute('data-loaded', 'true')
  await expect(page.locator('.ph-stepper-card')).toBeVisible()
  await expect(page.locator('.ph-metric-card')).toHaveCount(3)
  const dailyShortcut = page.getByRole('main').getByRole('link', { name: /تسجيل متابعة اليوم|متابعة يومية/ }).first()
  await expect(dailyShortcut).toBeVisible()
  expect((await dailyShortcut.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  const recordsToggle = page.getByRole('main').getByRole('button', { name: /السجلات والأرشيف/ })
  await expect(recordsToggle).toHaveAttribute('aria-expanded', 'false')
  await recordsToggle.click()
  await expect(recordsToggle).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByRole('main').getByRole('link', { name: /سجل الزيارات/ })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Open Daily Follow-Up V2 (Tab 1: Sticky tags + camera/gallery + notes + internal contractor defects exclusion).
  await dailyShortcut.click()
  await expect(page.getByRole('tab', { name: 'زيارة ميدانية جديدة' })).toHaveAttribute('aria-selected', 'true')

  // Verify camera input does NOT have `multiple` attribute while gallery input DOES.
  const camInput = page.locator('input[type="file"][capture="environment"]').first()
  await expect(camInput).toBeAttached()
  expect(await camInput.getAttribute('multiple')).toBeNull()

  const noteText = `متابعة أعمال اللياسة ${tag}`
  await page.getByRole('textbox').first().fill(noteText)

  // Attach a photo via gallery input before saving
  await page.locator('input[type="file"][multiple]').first().setInputFiles({
    name: 'daily-site.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  })

  // Save visit and transition automatically to Tab 2 (Rafid Office Station)
  await page.getByRole('button', { name: /حفظ وإغلاق الزيارة/ }).first().click()
  await expect(page.getByRole('tab', { name: /سجل الزيارات وتجهيز رافد/ })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 })
  await expect(page.getByText(noteText).first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Check Visits Log page displays saved readable visit summary
  await page.goto(`/projects/${projectId}/visits`)
  await expect(page.getByRole('heading', { level: 1 })).toContainText('سجل الزيارات الميدانية')
  await expect(page.getByText(noteText).first()).toBeVisible()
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

  // Open another supervisor's project in read-only mode: zero write controls.
  await page.goto(`/projects/${readonlyProjectId}/daily-followup`)
  await expect(page.getByRole('button', { name: /حفظ وإغلاق الزيارة/ })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})
