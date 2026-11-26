import { expect, test } from '@playwright/test'

export const authenticated = test.extend<{ session: void }>({
  session: [async ({ context, baseURL }, use) => {
    const response = await context.request.post(baseURL + '/api/login', {
      headers: { Origin: baseURL! }, data: { login: 'supervisor1', password: process.env.E2E_PASSWORD },
    })
    expect(response.status()).toBe(204)
    await use()
  }, { auto: true }],
})
