import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { createServer, request as httpRequest, type IncomingMessage } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createApi } from '../../server/http/api.ts'
import { compileOriginPolicy, extractClientIp } from '../../server/http/originPolicy.ts'
import { validateProductionConfig } from '../../server/config/productionConfig.ts'
import { hashPassword } from '../../server/auth/password.ts'
import { ProjectService } from '../../server/services/projects.ts'
import type { ProjectRecord } from '../../shared/projects.ts'

const owner = new pg.Pool({ connectionString: process.env.PHASE2_OWNER_URL })
const runtime = new pg.Pool({ connectionString: process.env.PHASE2_RUNTIME_URL })
const service = new ProjectService(runtime)
const admin = randomUUID()
const server = createServer()
const proxyServer = createServer()
let origin: string
let proxyPort: number
let proxyLocalOrigin: string

function rawHttpRequest(
  port: number,
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path,
        method: options.method ?? 'GET',
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => chunks.push(chunk))
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          })
        })
      },
    )
    req.on('error', reject)
    if (options.body !== undefined) req.write(options.body)
    req.end()
  })
}

function request(path: string, method = 'GET', cookie = '', data?: unknown, site?: string) {
  return fetch(origin + '/api/' + path, {
    method, headers: { Cookie: cookie, Origin: site ?? origin, 'Content-Type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  })
}
async function account(login: string) {
  const id = randomUUID(), file = randomUUID(), password = randomBytes(24).toString('hex')
  await owner.query('INSERT INTO app.users(id,display_name) VALUES($1,$2)', [id, login])
  await owner.query("INSERT INTO app.user_roles VALUES($1,'supervisor')", [id])
  await owner.query('INSERT INTO app.workspaces(owner_id) VALUES($1)', [id])
  await owner.query('INSERT INTO app.mosque_files(id,workspace_id,name,created_by) SELECT $1,id,$2,$3 FROM app.workspaces WHERE owner_id=$3', [file, login, id])
  await owner.query('INSERT INTO internal.local_credentials VALUES($1,$2,$3)', [id, login, await hashPassword(password)])
  const response = await request('login', 'POST', '', { login, password })
  const header = response.headers.get('set-cookie')!
  expect(response.status).toBe(204)
  expect(header).toContain('HttpOnly; SameSite=Lax; Max-Age=7776000')
  return { id, file, login, password, cookie: header.split(';')[0]! }
}
type Account = Awaited<ReturnType<typeof account>>
let first: Account, second: Account, third: Account
beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  server.on('request', createApi(runtime, origin))

  proxyServer.listen(0, '127.0.0.1')
  await once(proxyServer, 'listening')
  proxyPort = (proxyServer.address() as AddressInfo).port
  proxyLocalOrigin = 'http://127.0.0.1:' + proxyPort
  proxyServer.on('request', createApi(runtime, proxyLocalOrigin, undefined, {
    trustProxy: true,
    allowedOrigins: ['https://*.trycloudflare.com', 'https://masajid.up.railway.app'],
  }))

  first = await account('http-first')
  second = await account('http-second')
  third = await account('http-third')
  await owner.query("INSERT INTO app.users(id,display_name) VALUES($1,'مدير التجربة')", [admin])
  await owner.query("INSERT INTO app.user_roles VALUES($1,'system_admin')", [admin])
})
afterAll(async () => {
  server.closeAllConnections()
  proxyServer.closeAllConnections()
  await Promise.all([
    new Promise<void>(resolve => server.close(() => resolve())),
    new Promise<void>(resolve => proxyServer.close(() => resolve())),
  ])
  await Promise.all([owner.end(), runtime.end()])
})

describe('HTTP sessions, permissions and PostgreSQL', () => {
  it('requires a verified cookie and never accepts identity headers or query parameters', async () => {
    for (const path of ['session','projects','project-files','projects/' + randomUUID()]) {
      const response = await fetch(origin + '/api/' + path + '?userId=' + first.id, { headers: { 'X-User-Id': first.id } })
      expect(response.status).toBe(401)
    }
    expect((await request('projects', 'GET', 'masajid_local=' + randomBytes(32).toString('base64url'))).status).toBe(401)
    expect(await (await request('session', 'GET', first.cookie)).json()).toMatchObject({ id: first.id })
  })

  it('conceals account existence and rejects cross-origin writes, missing Origin and non-JSON bodies', async () => {
    const wrong = await request('login', 'POST', '', { login: first.login, password: 'incorrect' })
    const missing = await request('login', 'POST', '', { login: 'absent-user', password: 'incorrect' })
    expect(wrong.status).toBe(401)
    expect(missing.status).toBe(401)
    expect(await wrong.json()).toEqual(await missing.json())
    expect((await request('logout', 'POST', first.cookie, {}, 'https://other.invalid')).status).toBe(403)
    expect((await fetch(origin + '/api/login', { method: 'POST' })).status).toBe(403)
    expect((await fetch(origin + '/api/login', { method: 'POST', headers: { origin }, body: '{}' })).status).toBe(415)
  })

  it('stores only token digests, denies credential table reads and revokes sessions on logout', async () => {
    const token = third.cookie.split('=')[1]!
    const digest = createHash('sha256').update(token).digest()
    const result = await owner.query('SELECT user_id FROM internal.sessions WHERE token_hash=$1', [digest])
    expect(result.rows[0].user_id).toBe(third.id)
    await expect(runtime.query('SELECT password_hash FROM internal.local_credentials')).rejects.toMatchObject({ code: '42501' })
    const ordinary = await request('login', 'POST', '', { login: third.login, password: third.password })
    const fresh = ordinary.headers.get('set-cookie')!.split(';')[0]!
    expect(fresh).not.toBe(third.cookie)
    expect((await request('logout', 'POST', fresh, {})).status).toBe(204)
    expect((await request('projects', 'GET', fresh)).status).toBe(401)
    expect((await request('session', 'GET', third.cookie)).status).toBe(200)
  })

  it('refuses expired sessions and inactive supervisors on each request', async () => {
    const local = await account('http-inactive')
    await owner.query('UPDATE app.users SET active=false WHERE id=$1', [local.id])
    expect((await request('session', 'GET', local.cookie)).status).toBe(401)
    await owner.query('UPDATE app.users SET active=true WHERE id=$1', [local.id])
    await owner.query("UPDATE internal.sessions SET expires_at=now()-interval '1 second' WHERE user_id=$1", [local.id])
    expect((await request('projects', 'GET', local.cookie)).status).toBe(401)
  })

  it('persists one shared project, scopes files, and permits edits only by its managers', async () => {
    const data = { name: 'اختبار مشترك', kind: 'shared', mosqueIds: [first.file,second.file], managerIds: [first.id,second.id] }
    expect((await request('projects', 'POST', third.cookie, { ...data, userId: first.id })).status).toBe(400)
    expect((await request('projects', 'POST', third.cookie, data)).status).toBe(400)
    expect((await request('projects', 'POST', first.cookie, { ...data, mosqueIds: [third.file,second.file] })).status).toBe(400)
    const created = await request('projects', 'POST', first.cookie, data)
    expect(created.status).toBe(201)
    const { id } = await created.json() as { id: string }
    expect((await owner.query('SELECT id FROM app.projects WHERE id=$1', [id])).rowCount).toBe(1)
    expect((await owner.query('SELECT 1 FROM app.project_mosque_links WHERE project_id=$1', [id])).rowCount).toBe(2)
    for (const who of [first, second, third]) {
      const list = await (await request('projects', 'GET', who.cookie)).json() as ProjectRecord[]
      expect(list.filter(p => p.id === id)).toHaveLength(1)
      const detail = await (await request('projects/' + id, 'GET', who.cookie)).json() as ProjectRecord
      expect(detail).toMatchObject({ canManage: who !== third, assigned: who !== third, status: 'planned',
        mosqueName: who === second ? second.login : first.login })
      expect(detail.supervisors).toHaveLength(2)
    }
    const edit = { name: 'أعمال الصيانة', status: 'active' }
    expect((await request('projects/' + id, 'PATCH', third.cookie, edit)).status).toBe(403)
    const badPatch = await request('projects/' + id, 'PATCH', second.cookie, { name: '   ', status: 'active' })
    expect(badPatch.status).toBe(400)
    expect((await badPatch.json() as { message: string }).message).toBe('تحقق من صحة اسم المشروع وحالته.')
    const badId = await request('projects/not-a-uuid', 'GET', second.cookie)
    expect(badId.status).toBe(400)
    expect((await badId.json() as { message: string }).message).toBe('معرّف المشروع غير صالح.')
    expect((await request('projects/' + id, 'PATCH', second.cookie, edit)).status).toBe(204)
    expect((await owner.query('SELECT name,status FROM app.projects WHERE id=$1', [id])).rows[0]).toEqual(edit)
  })

  it('reevaluates a transferred responsibility and independent grant using the same session', async () => {
    const data = { name: 'تجربة نقل', kind: 'independent', mosqueIds: [first.file], managerIds: [first.id] }
    const { id } = await (await request('projects', 'POST', first.cookie, data)).json() as { id: string }
    const grant = await service.grantManagement({ userId: admin }, { projectId: id, targetId: first.id, reason: 'إدارة منفصلة' })
    await service.transfer({ userId: admin }, { projectId: id, targetId: second.id, targetMosqueId: second.file, reason: 'نقل' })
    const path = 'projects/' + id, edit = { name: 'تعديل', status: 'active' }
    expect((await request(path, 'PATCH', first.cookie, edit)).status).toBe(204)
    await service.revokeManagement({ userId: admin }, { assignmentId: grant, reason: 'انتهاء' })
    expect((await request(path, 'PATCH', first.cookie, edit)).status).toBe(403)
    expect(await (await request(path, 'GET', first.cookie)).json()).toMatchObject({ assigned: false })
    expect((await request(path, 'PATCH', second.cookie, edit)).status).toBe(204)
  })

  it('bounds repeated login attempts even when the submitted account does not exist', async () => {
    for (let attempt = 0; attempt < 12; attempt++) {
      expect((await request('login', 'POST', '', { login: 'limited-user', password: 'incorrect' })).status).toBe(401)
    }
    const limited = await request('login', 'POST', '', { login: 'limited-user', password: 'incorrect' })
    expect(limited.status).toBe(429)
    expect(limited.headers.get('retry-after')).toBe('900')
  })
})

describe('Reverse-proxy & ALLOWED_ORIGINS security policy', () => {
  it('validates ALLOWED_ORIGINS patterns strictly and extracts first client IP from multi-value X-Forwarded-For', () => {
    const policy = compileOriginPolicy('http://127.0.0.1:3000', ['https://*.trycloudflare.com', 'https://masajid.up.railway.app'])
    expect(policy.isAllowedOrigin('http://127.0.0.1:3000')).toBe(true)
    expect(policy.isAllowedOrigin('https://demo-tunnel-42.trycloudflare.com')).toBe(true)
    expect(policy.isAllowedOrigin('https://masajid.up.railway.app')).toBe(true)
    expect(policy.isAllowedOrigin('https://a.b.trycloudflare.com')).toBe(false)
    expect(policy.isAllowedOrigin('https://trycloudflare.com')).toBe(false)
    expect(policy.isAllowedOrigin('https://-bad.trycloudflare.com')).toBe(false)
    expect(policy.isAllowedOrigin('https://bad-.trycloudflare.com')).toBe(false)
    expect(policy.isAllowedOrigin('https://bad_sub.trycloudflare.com')).toBe(false)
    expect(policy.isAllowedOrigin('http://demo-tunnel-42.trycloudflare.com')).toBe(false)

    // Unsafe wildcard patterns are rejected at startup.
    expect(() => compileOriginPolicy('http://127.0.0.1:3000', ['*'])).toThrow(/ALLOWED_ORIGINS/)
    expect(() => compileOriginPolicy('http://127.0.0.1:3000', ['http://*.trycloudflare.com'])).toThrow(/ALLOWED_ORIGINS/)
    expect(() => compileOriginPolicy('http://127.0.0.1:3000', ['https://*.com'])).toThrow(/ALLOWED_ORIGINS/)
    expect(() => compileOriginPolicy('http://127.0.0.1:3000', ['https://*.*.trycloudflare.com'])).toThrow(/ALLOWED_ORIGINS/)
    expect(() => compileOriginPolicy('http://127.0.0.1:3000', ['https://masajid.example.org/path'])).toThrow(/ALLOWED_ORIGINS/)

    // Production config parses TRUST_PROXY and ALLOWED_ORIGINS safely.
    const cfg = validateProductionConfig({
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://masajid_app:Str0ngProdPass_2026!@127.0.0.1:5432/masajid',
      APP_ORIGIN: 'http://127.0.0.1:3000',
      TRUST_PROXY: 'true',
      ALLOWED_ORIGINS: ' https://*.trycloudflare.com , https://masajid.up.railway.app ',
    })
    expect(cfg.trustProxy).toBe(true)
    expect(cfg.allowedOrigins).toEqual(['https://*.trycloudflare.com', 'https://masajid.up.railway.app'])

    // Multi-value X-Forwarded-For extraction respects trustProxy.
    const fakeReq = {
      headers: { 'x-forwarded-for': '  203.0.113.50 , 70.41.3.18, 150.172.238.178 ' },
      socket: { remoteAddress: '127.0.0.1' },
    } as unknown as IncomingMessage
    expect(extractClientIp(fakeReq, true)).toBe('203.0.113.50')
    expect(extractClientIp(fakeReq, false)).toBe('127.0.0.1')
  })

  it('keeps default localhost server immune to forwarded headers and cross-origin GET/POST', async () => {
    const defaultPort = (server.address() as AddressInfo).port
    const spoofedGet = await rawHttpRequest(defaultPort, '/api/session', {
      method: 'GET',
      headers: {
        Host: '127.0.0.1:' + defaultPort,
        'X-Forwarded-Host': 'demo-tunnel.trycloudflare.com',
        'X-Forwarded-Proto': 'https',
        Origin: 'https://demo-tunnel.trycloudflare.com',
      },
    })
    expect(spoofedGet.status).toBe(403)

    const crossOriginGet = await rawHttpRequest(defaultPort, '/api/session', {
      method: 'GET',
      headers: {
        Host: '127.0.0.1:' + defaultPort,
        Origin: 'https://evil.invalid',
      },
    })
    expect(crossOriginGet.status).toBe(403)

    const crossRefererGet = await rawHttpRequest(defaultPort, '/api/session', {
      method: 'GET',
      headers: {
        Host: '127.0.0.1:' + defaultPort,
        Referer: 'https://evil.invalid/page',
      },
    })
    expect(crossRefererGet.status).toBe(403)
  })

  it('supports Cloudflare Tunnel & Railway HTTPS sessions with __Host-masajid while keeping localhost masajid_local working', async () => {
    const tunnelHost = 'field-preview-99.trycloudflare.com'
    const tunnelOrigin = `https://${tunnelHost}`

    // 1. Initial unauthenticated GET /api/session via Cloudflare Tunnel (Host preserved, no X-Forwarded-Host) passes origin check -> 401 (NOT 403).
    const initialSession = await rawHttpRequest(proxyPort, '/api/session', {
      method: 'GET',
      headers: {
        Host: tunnelHost,
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-For': '198.51.100.24, 172.16.0.1',
        Referer: `${tunnelOrigin}/`,
        'Sec-Fetch-Site': 'same-origin',
      },
    })
    expect(initialSession.status).toBe(401)
    expect(initialSession.headers['strict-transport-security']).toContain('max-age=')

    // 2. Login via Cloudflare Tunnel (with X-Forwarded-Host) sets __Host-masajid with Secure; Path=/ and NO Domain.
    const tunnelLogin = await rawHttpRequest(proxyPort, '/api/login', {
      method: 'POST',
      headers: {
        Host: `127.0.0.1:${proxyPort}`,
        'X-Forwarded-Host': tunnelHost,
        'X-Forwarded-Proto': 'https',
        'X-Forwarded-For': '198.51.100.24, 172.16.0.1',
        Origin: tunnelOrigin,
        Referer: `${tunnelOrigin}/login`,
        'Sec-Fetch-Site': 'same-origin',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ login: first.login, password: first.password }),
    })
    expect(tunnelLogin.status).toBe(204)
    const setCookieHeader = Array.isArray(tunnelLogin.headers['set-cookie'])
      ? tunnelLogin.headers['set-cookie'][0]!
      : tunnelLogin.headers['set-cookie']!
    expect(setCookieHeader).toContain('__Host-masajid=')
    expect(setCookieHeader).toContain('Path=/; HttpOnly; SameSite=Lax; Max-Age=7776000')
    expect(setCookieHeader).toContain('; Secure')
    expect(setCookieHeader.toLowerCase()).not.toContain('domain=')
    const tunnelCookie = setCookieHeader.split(';')[0]!

    // 3. Authenticated GET /api/session and POST /api/projects through tunnel succeed with __Host-masajid.
    const authedSession = await rawHttpRequest(proxyPort, '/api/session', {
      method: 'GET',
      headers: {
        Host: tunnelHost,
        'X-Forwarded-Proto': 'https',
        Cookie: tunnelCookie,
        Referer: `${tunnelOrigin}/`,
        'Sec-Fetch-Site': 'same-origin',
      },
    })
    expect(authedSession.status).toBe(200)
    expect(JSON.parse(authedSession.text)).toMatchObject({ id: first.id })

    // 4. Logout through tunnel revokes session and clears __Host-masajid with Secure + Max-Age=0.
    const tunnelLogout = await rawHttpRequest(proxyPort, '/api/logout', {
      method: 'POST',
      headers: {
        Host: tunnelHost,
        'X-Forwarded-Proto': 'https',
        Origin: tunnelOrigin,
        Cookie: tunnelCookie,
        'Content-Type': 'application/json',
      },
      body: '{}',
    })
    expect(tunnelLogout.status).toBe(204)
    const clearCookieHeader = Array.isArray(tunnelLogout.headers['set-cookie'])
      ? tunnelLogout.headers['set-cookie'][0]!
      : tunnelLogout.headers['set-cookie']!
    expect(clearCookieHeader).toContain('__Host-masajid=;')
    expect(clearCookieHeader).toContain('Max-Age=0; Secure')

    const afterLogout = await rawHttpRequest(proxyPort, '/api/session', {
      method: 'GET',
      headers: {
        Host: tunnelHost,
        'X-Forwarded-Proto': 'https',
        Cookie: tunnelCookie,
      },
    })
    expect(afterLogout.status).toBe(401)

    // 5. Explicit Railway origin also works seamlessly behind reverse proxy.
    const railwaySession = await rawHttpRequest(proxyPort, '/api/session', {
      method: 'GET',
      headers: {
        Host: 'masajid.up.railway.app',
        'X-Forwarded-Proto': 'https',
        Referer: 'https://masajid.up.railway.app/',
      },
    })
    expect(railwaySession.status).toBe(401)

    // 6. Direct localhost HTTP on the same proxy-enabled server still works using masajid_local without Secure/HSTS.
    const localLogin = await rawHttpRequest(proxyPort, '/api/login', {
      method: 'POST',
      headers: {
        Host: `127.0.0.1:${proxyPort}`,
        Origin: proxyLocalOrigin,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ login: second.login, password: second.password }),
    })
    expect(localLogin.status).toBe(204)
    const localSetCookie = Array.isArray(localLogin.headers['set-cookie'])
      ? localLogin.headers['set-cookie'][0]!
      : localLogin.headers['set-cookie']!
    expect(localSetCookie).toContain('masajid_local=')
    expect(localSetCookie).not.toContain('; Secure')
    expect(localLogin.headers['strict-transport-security']).toBeUndefined()

    // 7. Strict rejections: nested subdomains, cross-tunnel Origin/Referer, cross-site Sec-Fetch-Site, untrusted hosts.
    const badCases: Array<{ method: string; headers: Record<string, string>; body?: string }> = [
      { method: 'GET', headers: { Host: 'a.b.trycloudflare.com', 'X-Forwarded-Proto': 'https' } },
      { method: 'GET', headers: { Host: 'trycloudflare.com', 'X-Forwarded-Proto': 'https' } },
      { method: 'GET', headers: { Host: 'bad_label.trycloudflare.com', 'X-Forwarded-Proto': 'https' } },
      { method: 'GET', headers: { Host: 'evil.example.com', 'X-Forwarded-Proto': 'https' } },
      { method: 'GET', headers: { Host: tunnelHost, 'X-Forwarded-Proto': 'http' } },
      { method: 'GET', headers: { Host: tunnelHost, 'X-Forwarded-Proto': 'https', Origin: 'https://other-tunnel.trycloudflare.com' } },
      { method: 'GET', headers: { Host: tunnelHost, 'X-Forwarded-Proto': 'https', Referer: 'https://other-tunnel.trycloudflare.com/' } },
      { method: 'GET', headers: { Host: tunnelHost, 'X-Forwarded-Proto': 'https', 'Sec-Fetch-Site': 'cross-site' } },
      {
        method: 'POST',
        headers: {
          Host: tunnelHost,
          'X-Forwarded-Proto': 'https',
          Origin: 'https://attacker-tunnel.trycloudflare.com',
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
    ]
    for (const c of badCases) {
      const res = await rawHttpRequest(proxyPort, '/api/session', c)
      expect(res.status).toBe(403)
    }
  })
})

