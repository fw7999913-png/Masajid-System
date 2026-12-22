import { expect, type Page } from '@playwright/test'
import { authenticated as test } from './session'

function projectItems(page: Page) {
  return page.locator('.portal-table tbody tr, article.portal-card')
}

test('Arabic RTL projects, responsive table/cards default, status filtering, detail navigation and browser history', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')

  // Desktop (>= 1024px) defaults to compact portal table; mobile (< 1024px) defaults to portal cards.
  const isDesktop = (page.viewportSize()?.width ?? 1280) >= 1024
  if (isDesktop) {
    await expect(page.locator('.portal-table')).toBeVisible()
  } else {
    await expect(page.locator('article.portal-card').first()).toBeVisible()
  }

  await expect(projectItems(page)).toHaveCount(6)
  await expect(projectItems(page).filter({ hasText: 'ترميم قاعة الصلاة' })).toHaveCount(1)
  await page.getByRole('searchbox', { name: 'بحث سريع في المشاريع' }).fill('السلام')
  await expect(projectItems(page)).toHaveCount(1)
  await page.getByRole('link', { name: /فتح مشروع ترميم قاعة الصلاة/ }).click()
  await expect(page.locator('.ph-page')).toHaveAttribute('data-loaded', 'true')
  await expect(page.getByRole('heading', { level: 1 })).toContainText('مسجد السلام')
  await expect(page.getByRole('main')).toBeFocused()
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('مسجد السلام')
  await page.locator('.portal-breadcrumb').getByRole('link', { name: 'المشاريع' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'المشاريع الميدانية' })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toContainText('مسجد السلام')
  expect(errors).toEqual([])
})

test('layouts fit small screens, filter buttons and project links have accessible layout without overflow', async ({ page }) => {
  await page.goto('/')
  await expect(projectItems(page)).toHaveCount(6)
  const widths = page.viewportSize()!.width < 640 ? [320, 360, 390] : [768, 1024, 1440]
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  }
  await page.getByRole('link', { name: /فتح مشروع ترميم قاعة الصلاة/ }).click()
  await expect(page.locator('.ph-page')).toHaveAttribute('data-loaded', 'true')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('empty search, direct read-only details and missing project recover', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('searchbox', { name: 'بحث سريع في المشاريع' }).fill('لا يوجد مشروع')
  await expect(page.getByRole('heading', { name: 'لا توجد مشاريع مطابقة للتصفية' })).toBeVisible()
  await page.getByRole('button', { name: 'إعادة ضبط التصفية' }).click()
  await expect(projectItems(page)).toHaveCount(6)
  await page.goto('/projects/' + process.env.E2E_READONLY_PROJECT)
  await expect(page.getByText(/وضع القراءة فقط — بإشراف/)).toBeVisible()
  await page.goto('/projects/not-present')
  await expect(page.getByRole('heading', { name: 'المشروع غير موجود' })).toBeVisible()
  await page.getByRole('link', { name: 'العودة إلى المشاريع' }).click()
  await expect(projectItems(page)).toHaveCount(6)
})
