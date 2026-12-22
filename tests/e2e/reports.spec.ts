import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

async function login(page: Page, name: string, password: string) {
  await page.getByLabel('اسم الدخول').fill(name)
  await page.getByLabel('كلمة المرور').fill(password)
  await page.getByRole('button', { name: 'دخول', exact: true }).click()
}

test('official association branding renders without overflow and exports project & form PDF and Excel reports', async ({ page }) => {
  const projectId = process.env.E2E_OWN_PROJECT!
  await page.goto(`/projects/${projectId}`)

  // Verify official جمعية عمارة بيوت الله logo on Login screen.
  const loginLogo = page.locator('.login-logo')
  await expect(loginLogo).toBeVisible()
  expect(await loginLogo.evaluate((img: HTMLImageElement) => img.naturalWidth > 0)).toBe(true)

  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)

  // Verify official association branding in Workspace Dark Top Bar & zero horizontal overflow.
  const topbarBrand = page.locator('header.portal-dark-topbar').getByRole('link', { name: /جمعية عمارة بيوت الله/ })
  await expect(topbarBrand).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Verify Reports shortcut exists with >=44px touch target and opens Reports page.
  const reportsShortcut = page.getByRole('main').getByRole('link', { name: /التقارير/ }).first()
  await expect(reportsShortcut).toBeVisible()
  expect((await reportsShortcut.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await reportsShortcut.click()

  await expect(page.getByRole('heading', { level: 1, name: 'التقارير الرسمية (PDF وExcel)' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  // Download Executive Summary PDF and confirm valid %PDF signature.
  const [pdfDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /تنزيل PDF — الملخص التنفيذي/ }).click(),
  ])
  expect(pdfDownload.suggestedFilename()).toMatch(/\.pdf$/i)
  const pdfPath = await pdfDownload.path()
  expect(pdfPath).toBeTruthy()
  const pdfBytes = readFileSync(pdfPath!)
  expect(pdfBytes.subarray(0, 5).toString('ascii')).toBe('%PDF-')

  // Download Costs Excel and confirm valid ZIP/OOXML signature.
  const [xlsxDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /تنزيل Excel — الكميات والتكاليف/ }).click(),
  ])
  expect(xlsxDownload.suggestedFilename()).toMatch(/\.xlsx$/i)
  const xlsxPath = await xlsxDownload.path()
  expect(xlsxPath).toBeTruthy()
  const xlsxBytes = readFileSync(xlsxPath!)
  expect(xlsxBytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))).toBe(true)

  // Open V17 F01 form, save draft, and verify Official A4 PDF preview view renders cleanly.
  await page.goto(`/projects/${projectId}/forms`)
  await page.getByRole('searchbox', { name: /ابحث في الاستمارات الهندسية/ }).fill('F01')
  await page.locator('.fc-card').first().getByRole('link', { name: /فتح الاستمارة/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('الحفر')
  await page.getByRole('button', { name: 'حفظ المسودة' }).first().click()
  await expect(page).toHaveURL(/\/forms\/submissions\//)
  await page.getByRole('tab', { name: /معاينة .*PDF/ }).click()
  await expect(page.getByText('12 صورة/صفحة (3×4)')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('read-only supervisor can open Reports page and download Excel report for another supervisor project', async ({ page }) => {
  const readonlyProjectId = process.env.E2E_READONLY_PROJECT!

  await page.goto(`/projects/${readonlyProjectId}/reports`)
  await login(page, 'supervisor1', process.env.E2E_PASSWORD!)

  await expect(page.getByRole('heading', { level: 1, name: 'التقارير الرسمية (PDF وExcel)' })).toBeVisible()
  await expect(page.getByText(/وضع القراءة فقط — بإشراف/)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /تنزيل Excel — الملخص التنفيذي/ }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/\.xlsx$/i)
})
