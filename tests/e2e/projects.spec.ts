import { expect, type Page } from '@playwright/test'
import { authenticated as test } from './session'

function projectItems(page: Page) {
  return page.locator('.projects-table tbody tr, article.project-card')
}

test('Arabic RTL projects, responsive table/cards default, tab filtering, detail navigation and browser history', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'ar')
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')

  // Desktop (>= 1024px) defaults to compact table; mobile (< 1024px) defaults to cards.
  const isDesktop = (page.viewportSize()?.width ?? 1280) >= 1024
  if (isDesktop) {
    await expect(page.locator('.projects-table')).toBeVisible()
  } else {
    await expect(page.locator('article.project-card').first()).toBeVisible()
  }

  await expect(projectItems(page)).toHaveCount(4)
  await page.getByRole('tab', { name: /جميع المشاريع/ }).click()
  await expect(projectItems(page)).toHaveCount(6)
  await expect(projectItems(page).filter({ hasText: 'ترميم قاعة الصلاة' })).toHaveCount(1)
  await page.getByRole('tab', { name: /المشاريع المشتركة/ }).click()
  await expect(projectItems(page)).toHaveCount(2)
  await page.getByRole('searchbox').fill('السلام')
  await expect(projectItems(page)).toHaveCount(1)
  await page.getByRole('link', { name: /فتح مشروع ترميم قاعة الصلاة/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('ترميم قاعة الصلاة')
  await expect(page.getByRole('main')).toBeFocused()
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('ترميم قاعة الصلاة')
  await page.getByRole('link', { name: 'العودة إلى المشاريع' }).click()
  await expect(page.getByRole('searchbox')).toHaveValue('السلام')
  await expect(page.getByRole('tab', { name: /المشاريع المشتركة/ })).toHaveAttribute('aria-selected', 'true')
  await page.goBack()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('ترميم قاعة الصلاة')
  expect(errors).toEqual([])
})

test('layouts fit small screens, tabs and project links have large touch targets', async ({ page }) => {
  await page.goto('/?view=all')
  await expect(projectItems(page)).toHaveCount(6)
  const widths = page.viewportSize()!.width < 640 ? [320, 360, 390] : [768, 1024, 1440]
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    for (const tab of await page.getByRole('tab').all()) {
      const rect = await tab.boundingBox()
      expect(rect!.height).toBeGreaterThanOrEqual(44)
      expect(rect!.width).toBeGreaterThanOrEqual(44)
    }
    for (const link of await page.getByRole('link', { name: /فتح مشروع/ }).all()) {
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
  }
  await page.getByRole('link', { name: /فتح مشروع ترميم قاعة الصلاة/ }).click()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('empty search, direct read-only details and missing project recover', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('searchbox').fill('لا يوجد مشروع')
  await expect(page.getByRole('heading', { name: 'لا توجد مشاريع تطابق بحثك' })).toBeVisible()
  await page.getByRole('button', { name: 'مسح البحث' }).click()
  await expect(projectItems(page)).toHaveCount(4)
  await page.goto('/projects/' + process.env.E2E_READONLY_PROJECT)
  await expect(page.getByText(/وضع القراءة فقط — بإشراف/)).toBeVisible()
  await page.goto('/projects/not-present')
  await expect(page.getByRole('heading', { name: 'المشروع غير موجود' })).toBeVisible()
  await page.getByRole('link', { name: 'العودة إلى المشاريع' }).click()
  await expect(projectItems(page)).toHaveCount(4)
})
