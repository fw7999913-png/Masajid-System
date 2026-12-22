import { readFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { expect, test } from '@playwright/test'

const artifact = fileURLToPath(new URL('../../Masajid-Preview.html', import.meta.url))
const artifactURL = pathToFileURL(artifact).href
const documentURL = 'https://masajid-preview.invalid/Masajid-Preview.html'

test.beforeEach(async ({ page, context }, testInfo) => {
  const errors: string[] = []
  const networkRequests: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  // Every network request is blocked. Only the single document is supplied from
  // disk; no real HTTPS site, server, or external dependency exists in this test.
  await context.route('**/*', async (route) => {
    const requestUrl = route.request().url()
    const baseUrl = requestUrl.split('#')[0]
    if (testInfo.project.name === 'local-file' && route.request().isNavigationRequest() && baseUrl === artifactURL) {
      await route.continue()
    } else if (route.request().isNavigationRequest() && baseUrl === documentURL) {
      await route.fulfill({ contentType: 'text/html', body: await readFile(artifact, 'utf8') })
    } else {
      networkRequests.push(requestUrl)
      await route.abort()
    }
  })
  if (testInfo.project.name === 'local-file') {
    try { await page.goto(artifactURL) }
    catch (error) {
      if (String(error).includes('ERR_BLOCKED_BY_ADMINISTRATOR')) {
        test.skip(true, 'Managed Chromium blocks file://; direct Windows opening must be verified by the reviewer.')
      }
      throw error
    }
  } else {
    await page.goto(documentURL)
  }
  await expect(page.locator('.portal-table tbody tr, article.portal-card')).toHaveCount(6)
  // Store checks as test cleanup so they cover all interactions and reloads.
  testInfo.attach('verification-mode', { body: testInfo.project.name, contentType: 'text/plain' })
  await page.exposeFunction('assertOfflineClean', () => {
    expect(errors).toEqual([])
    expect(networkRequests).toEqual([])
  })
})

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.status !== 'skipped' && !page.isClosed()) {
    await page.evaluate(async () => {
      const verify = (window as unknown as { assertOfflineClean?: () => Promise<void> }).assertOfflineClean
      await verify?.()
    })
  }
})

test('status filters, table/cards switch, Arabic search, project navigation, return and reload work offline', async ({ page }) => {
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
  const items = page.locator('.portal-table tbody tr, article.portal-card')
  await expect(items).toHaveCount(6)
  await page.getByRole('button', { name: 'بطاقات' }).click()
  await expect(page.locator('article.portal-card')).toHaveCount(6)
  await expect(page.locator('article.portal-card').filter({ hasText: 'ترميم قاعة الصلاة' })).toHaveCount(1)
  await page.getByRole('button', { name: 'جدول' }).click()
  await expect(page.locator('.portal-table tbody tr')).toHaveCount(6)
  await page.getByRole('searchbox', { name: 'بحث سريع في المشاريع' }).fill('السلام')
  await expect(items).toHaveCount(1)
  await page.getByRole('link', { name: /فتح مشروع ترميم قاعة الصلاة/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('ترميم قاعة الصلاة')
  expect(new URL(page.url()).hash).toContain('/projects/demo-project-02')
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('ترميم قاعة الصلاة')
  await page.getByRole('link', { name: 'العودة إلى المشاريع' }).click()
  await expect(page.getByRole('searchbox', { name: 'بحث سريع في المشاريع' })).toHaveValue('السلام')
  await expect(items).toHaveCount(1)
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('ترميم قاعة الصلاة')
})

test('empty search can be cleared and the other supervisor project stays read-only', async ({ page }) => {
  const items = page.locator('.portal-table tbody tr, article.portal-card')
  await page.getByRole('searchbox', { name: 'بحث سريع في المشاريع' }).fill('بحث بلا نتائج')
  await expect(page.getByRole('heading', { name: 'لا توجد مشاريع مطابقة للتصفية' })).toBeVisible()
  await page.getByRole('button', { name: 'إعادة ضبط التصفية' }).click()
  await expect(items).toHaveCount(6)
  await page.getByRole('link', { name: /فتح مشروع معالجة تسربات السطح/ }).click()
  await expect(page.getByText('للقراءة فقط · لست مكلّفًا بهذا المشروع')).toBeVisible()
})

test('responsive layout and skip link preserve the hash route', async ({ page }) => {
  for (const width of [360, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  }
  const before = page.url()
  await page.getByRole('link', { name: 'تجاوز إلى المحتوى' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()
  expect(page.url()).toBe(before)
  await expect(page.locator('.portal-table tbody tr, article.portal-card')).toHaveCount(6)
})
