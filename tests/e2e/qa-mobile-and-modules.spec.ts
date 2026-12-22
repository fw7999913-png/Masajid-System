import { expect, test, type Locator, type Page } from '@playwright/test'

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
)

async function login(page: Page, name: string, password: string) {
  await page.getByLabel('اسم الدخول').fill(name)
  await page.getByLabel('كلمة المرور').fill(password)
  await page.getByRole('button', { name: 'دخول', exact: true }).click()
}

async function assertNoHorizontalOverflow(page: Page, contextLabel: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }))
  expect(
    metrics.scrollWidth,
    `Horizontal overflow detected on ${contextLabel}: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`,
  ).toBeLessThanOrEqual(metrics.clientWidth)
}

async function assertModalFitsViewport(page: Page, modalCard: Locator, viewportWidth: number, label: string) {
  await expect(modalCard).toBeVisible()
  const box = await modalCard.boundingBox()
  expect(box, `Modal "${label}" must have a visible bounding box`).toBeTruthy()
  expect(box!.x, `Modal "${label}" left edge clipped (${box!.x})`).toBeGreaterThanOrEqual(-0.5)
  expect(
    box!.x + box!.width,
    `Modal "${label}" right edge overflows viewport (${box!.x + box!.width} > ${viewportWidth})`,
  ).toBeLessThanOrEqual(viewportWidth + 0.5)
  const internalOverflow = await modalCard.evaluate((el) => el.scrollWidth > el.clientWidth + 1)
  expect(internalOverflow, `Modal "${label}" has internal horizontal overflow`).toBe(false)
  await assertNoHorizontalOverflow(page, `${label} modal`)
}

async function assertCameraInputsHaveNoMultiple(page: Page, screenLabel: string) {
  const camInputs = page.locator('input[type="file"][capture]')
  const count = await camInputs.count()
  expect(count, `Expected at least one camera input on ${screenLabel}`).toBeGreaterThan(0)
  for (let i = 0; i < count; i++) {
    const multipleAttr = await camInputs.nth(i).getAttribute('multiple')
    expect(multipleAttr, `Camera input #${i} on ${screenLabel} MUST NOT have multiple attribute`).toBeNull()
  }
}

test('QA Mobile (375x812) & Desktop (1440x900): zero console errors, zero overflow, camera input without multiple, and all 3 modals fit inside mobile viewport', async ({ page }, info) => {
  test.setTimeout(90_000)

  const isMobileRun = info.project.name.includes('mobile')
  const viewport = isMobileRun ? { width: 375, height: 812 } : { width: 1440, height: 900 }
  const modeLabel = isMobileRun ? 'mobile 375x812' : 'desktop 1440x900'
  await page.setViewportSize(viewport)

  const consoleErrors: string[] = []
  const pageErrors: string[] = []
  page.on('pageerror', (err) => {
    pageErrors.push(err.message)
  })

  const projectId = process.env.E2E_OWN_PROJECT!

  // 1. Project Home screen
  await page.goto(`/projects/${projectId}`)
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)
  await expect(page.locator('.ph-page')).toHaveAttribute('data-loaded', 'true')
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text())
  })
  await assertNoHorizontalOverflow(page, `Project Home (${modeLabel})`)

  // 2. 41 Engineering Forms Catalog
  await page.goto(`/projects/${projectId}/forms`)
  await expect(page.locator('.fc-card')).toHaveCount(41)
  await assertNoHorizontalOverflow(page, `Forms Catalog (${modeLabel})`)

  // 3. Multi-batch Form F08 + Modals ("إضافة دفعة جديدة" & "نسخ سجل رافد الجاهز") + Camera input check
  await page.getByRole('searchbox', { name: /ابحث في الاستمارات الهندسية/ }).fill('F08')
  await page.locator('.fc-card', { hasText: 'F08' }).first().getByRole('link', { name: 'فتح الاستمارة' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('الأعمدة')
  await assertCameraInputsHaveNoMultiple(page, `F08 Form (${modeLabel})`)
  await assertNoHorizontalOverflow(page, `F08 Form (${modeLabel})`)

  // Modal 1: Add New Batch
  await page.getByRole('button', { name: /إضافة دفعة/ }).click()
  const addBatchDialog = page.getByRole('dialog', { name: /إضافة دفعة/ })
  await assertModalFitsViewport(page, addBatchDialog.locator('.fe-modal-card'), viewport.width, `Add Batch (${modeLabel})`)
  await addBatchDialog.getByRole('button', { name: 'إلغاء' }).click()
  await expect(addBatchDialog).toHaveCount(0)

  // Modal 2: Copy Ready Rafid Log
  await page.getByRole('button', { name: /نسخ سجل رافد الجاهز/ }).click()
  const rafidDialog = page.getByRole('dialog', { name: /نسخ سجل رافد الجاهز/ })
  await assertModalFitsViewport(page, rafidDialog.locator('.fe-modal-card'), viewport.width, `Rafid Log (${modeLabel})`)
  await rafidDialog.getByRole('button', { name: 'إغلاق', exact: true }).first().click()
  await expect(rafidDialog).toHaveCount(0)

  // 4. Daily Follow-Up (Tab 1: New Visit + Camera check; Tab 2: Office Station + Share Photos Modal)
  await page.goto(`/projects/${projectId}/daily-followup`)
  await expect(page.getByRole('tab', { name: 'زيارة ميدانية جديدة' })).toHaveAttribute('aria-selected', 'true')
  await assertCameraInputsHaveNoMultiple(page, `Daily Follow-Up (${modeLabel})`)
  await assertNoHorizontalOverflow(page, `Daily Follow-Up Tab 1 (${modeLabel})`)

  // Create a quick visit with 1 photo so we can open the Share Photos Modal in Tab 2
  const noteText = `فحص تجاوب الجوال ${modeLabel}`
  await page.getByRole('textbox').first().fill(noteText)
  await page.locator('input[type="file"][multiple]').first().setInputFiles({
    name: 'qa-site-photo.png',
    mimeType: 'image/png',
    buffer: TINY_PNG,
  })
  await page.getByRole('button', { name: /حفظ وإغلاق الزيارة/ }).first().click()
  await expect(page.getByRole('tab', { name: /سجل الزيارات وتجهيز رافد/ })).toHaveAttribute('aria-selected', 'true', {
    timeout: 15_000,
  })
  await assertNoHorizontalOverflow(page, `Daily Follow-Up Tab 2 (${modeLabel})`)

  // Select the uploaded photo checkbox and open Modal 3: Share Selected Photos with Additional Sections
  const photoCheckbox = page.locator('.dv-photo-check-wrap input[type="checkbox"]').first()
  await expect(photoCheckbox).toBeVisible({ timeout: 10_000 })
  await photoCheckbox.check()
  await page.getByRole('button', { name: /مشاركة نسخة مع قسم آخر/ }).click()
  const shareDialog = page.getByRole('dialog', { name: /مشاركة .* مع قسم آخر/ })
  await assertModalFitsViewport(page, shareDialog.locator('.fe-modal-card'), viewport.width, `Share Photos (${modeLabel})`)
  await shareDialog.getByRole('button', { name: 'إلغاء' }).click()
  await expect(shareDialog).toHaveCount(0)

  expect(consoleErrors, `Unexpected console.error messages on ${modeLabel}`).toEqual([])
  expect(pageErrors, `Unexpected uncaught pageerror exceptions on ${modeLabel}`).toEqual([])
})
