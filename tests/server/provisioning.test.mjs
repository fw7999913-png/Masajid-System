import process from 'node:process'
import pg from 'pg'
import { afterAll, expect, it } from 'vitest'
import { initializeAccounts } from '../../scripts/local/accounts.mjs'
import { Sessions, InvalidLogin } from '../../server/auth/sessions.ts'
import { createApi } from '../../server/http/api.ts'
import { ProjectService } from '../../server/services/projects.ts'

const runtime = new pg.Pool({ connectionString: process.env.PHASE2_RUNTIME_URL })
afterAll(() => runtime.end())

it('reopens persisted data and rotates a local review password without duplicating the account or files', async () => {
  const options = { login: 'local-review', name: 'مشرف المراجعة' }
  const { account } = await initializeAccounts(process.env.PHASE2_OWNER_URL, options)
  const sessions = new Sessions(runtime)
  const token = await sessions.login({ login: account.login, password: account.password }, 'local-test')
  const actor = { userId: (await sessions.user(token)).id }
  const projects = new ProjectService(runtime)
  const files = (await projects.fileChoices(actor)).filter(f => f.ownerId === actor.userId)
  expect(files).toHaveLength(1)
  const id = await projects.create(actor, { name: 'اختبار بقاء البيانات', kind: 'independent', mosqueIds: [files[0].id], managerIds: [actor.userId] })
  const { account: rotated, sample } = await initializeAccounts(process.env.PHASE2_OWNER_URL, options)
  expect(sample).toBeUndefined()
  expect(rotated.id).toBe(actor.userId)
  expect(rotated.password).not.toBe(account.password)
  expect(await sessions.user(token)).toBeUndefined()
  await expect(sessions.login({ login: account.login, password: account.password }, 'local-test')).rejects.toBeInstanceOf(InvalidLogin)
  const replacement = await sessions.login({ login: rotated.login, password: rotated.password }, 'local-test')
  const reopened = { userId: (await sessions.user(replacement)).id }
  expect(await projects.find(reopened, id)).toMatchObject({ id, canManage: true })
  expect((await projects.fileChoices(reopened)).filter(f => f.ownerId === reopened.userId)).toEqual(files)
})

it('permits plain HTTP configuration only on loopback', () => {
  expect(() => createApi(runtime, 'http://review.invalid')).toThrow('loopback')
  expect(() => createApi(runtime, 'https://review.invalid')).not.toThrow()
})
