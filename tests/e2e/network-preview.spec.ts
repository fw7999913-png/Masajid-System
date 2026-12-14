import { networkInterfaces } from 'node:os'
import { expect } from '@playwright/test'
import { authenticated as test } from './session'

test('serves HTML and modules through the network interface and renders the app', async ({ page, baseURL }) => {
  const address = Object.values(networkInterfaces()).flat()
    .find((entry) => entry?.family === 'IPv4' && !entry.internal)?.address
  // Fail explicitly rather than silently reducing this regression check to localhost.
  expect(address, 'A network interface is required to validate cloud forwarding').toBeTruthy()
  const url = new URL(process.env.E2E_ASSETS!)
  url.hostname = address!
  // Chromium's managed egress proxy denies private IP navigation. Check the
  // listener using Node HTTP, then validate rendering at the local browser URL.
  // This does not assert that the Codex preview forwarding URL was exercised.
  const networkResponse = await fetch(url)
  expect(networkResponse.status).toBe(200)
  const html = await networkResponse.text()
  const scriptPaths = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((match) => match[1]!)
  expect(scriptPaths.length).toBeGreaterThan(0)
  for (const path of scriptPaths) {
    const module = await fetch(new URL(path, url))
    expect(module.status).toBe(200)
    expect(module.headers.get('content-type')).toMatch(/javascript/)
  }
  const failures: string[] = []
  page.on('pageerror', (error) => failures.push(error.message))
  page.on('requestfailed', (request) => failures.push(`${request.method()} ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) failures.push(`${response.status()} ${response.url()}`)
  })
  const response = await page.goto(baseURL!)
  expect(response?.status()).toBe(200)
  const items = page.locator('.projects-table tbody tr, article.project-card')
  await expect(items).toHaveCount(4)
  await expect(page.getByRole('tab', { name: /مشاريعي/ })).toBeVisible()
  await page.getByRole('tab', { name: /جميع المشاريع/ }).click()
  await expect(items).toHaveCount(6)
  await page.getByRole('link', { name: /فتح مشروع ترميم قاعة الصلاة/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('ترميم قاعة الصلاة')
  await expect(page.locator('.project-dashboard')).toHaveAttribute('data-loaded', 'true')
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('ترميم قاعة الصلاة')
  await expect(page.locator('.project-dashboard')).toHaveAttribute('data-loaded', 'true')
  expect(failures).toEqual([])
})
