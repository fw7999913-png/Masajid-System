// Standalone production HTTP server combining /api/* handler and static built SPA from dist/
// with strict security headers, path-traversal defense, runtime-role check, and clean shutdown.
import { createServer as httpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { once } from 'node:events'
import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import pg from 'pg'
import { buildPgPoolConfig } from '../config/pgPool.ts'
import { validateProductionConfig, type ProductionRuntimeConfig } from '../config/productionConfig.ts'
import { assertRuntimeRole } from '../data/session.ts'
import { closePdfRenderer } from '../services/reports/pdfRenderer.ts'
import { TrashService } from '../services/trash.ts'
import { LocalDiskStorageAdapter } from '../storage/localStorage.ts'
import { applySecurityHeaders, createApi } from './api.ts'
import { isSecureRequest } from './originPolicy.ts'

export const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.pfb': 'application/x-font-type1',
  '.bcmap': 'application/octet-stream',
}

export function serveStaticFile(
  distDir: string,
  req: IncomingMessage,
  res: ServerResponse,
  isSecure: boolean,
): void {
  applySecurityHeaders(res, isSecure)
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.end('Method Not Allowed')
    return
  }

  let pathname: string
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname)
  } catch {
    res.statusCode = 400
    res.end('Bad Request')
    return
  }

  const normalizedRel = path.posix.normalize(pathname).replace(/^\/+/, '')
  const candidate = path.resolve(distDir, normalizedRel)
  const insideDist = candidate === distDir || candidate.startsWith(distDir + path.sep)

  let filePath: string | null = null
  if (insideDist && existsSync(candidate)) {
    try {
      if (statSync(candidate).isFile()) filePath = candidate
    } catch {
      filePath = null
    }
  }

  // SPA fallback to dist/index.html for client-side routes (never for missing /assets/*, /icons/*, or /pdfjs/* files)
  if (!filePath) {
    if (
      normalizedRel.startsWith('assets/') ||
      normalizedRel.startsWith('icons/') ||
      normalizedRel.startsWith('pdfjs/')
    ) {
      res.statusCode = 404
      res.end('Not Found')
      return
    }
    const indexPath = path.join(distDir, 'index.html')
    if (!existsSync(indexPath)) {
      res.statusCode = 503
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      res.end('Frontend build not found. Run npm run build first.')
      return
    }
    filePath = indexPath
  }

  const ext = path.extname(filePath).toLowerCase()
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream'
  const content = readFileSync(filePath)
  res.statusCode = 200
  res.setHeader('Content-Type', contentType)
  res.setHeader('Content-Length', String(content.length))
  const cacheControl = normalizedRel.startsWith('assets/')
    ? 'public, max-age=31536000, immutable'
    : normalizedRel.startsWith('icons/') || normalizedRel.startsWith('pdfjs/')
      ? 'public, max-age=604800'
      : 'no-cache'
  res.setHeader('Cache-Control', cacheControl)
  if (req.method === 'HEAD') {
    res.end()
  } else {
    res.end(content)
  }
}

export async function startProductionServer(
  env: NodeJS.ProcessEnv = process.env,
  distDir = path.resolve('dist'),
): Promise<{ config: ProductionRuntimeConfig; origin: string; close: () => Promise<void> }> {
  const config = validateProductionConfig(env)
  const pool = new pg.Pool(buildPgPoolConfig(config.databaseUrl, env))
  await assertRuntimeRole(pool).catch(async (err) => {
    await pool.end()
    throw err
  })

  const storage = new LocalDiskStorageAdapter(config.storageDir)
  const allowHttpLan = (env.ALLOW_HTTP_LAN ?? '').trim().toLowerCase() === 'true'
  const primaryProtocol = new URL(config.appOrigin).protocol as 'http:' | 'https:'
  const apiHandler = createApi(pool, config.appOrigin, storage, {
    cookieSecure: config.cookieSecure,
    storageDir: config.storageDir,
    backupDir: config.backupDir,
    allowHttpLan,
    allowedOrigins: config.allowedOrigins,
    trustProxy: config.trustProxy,
    trashRetentionDays: config.trashRetentionDays,
    sessionOptions: {
      maxAccountAttempts: config.loginMaxAccountAttempts,
      maxIpAttempts: config.loginMaxIpAttempts,
      windowSeconds: config.loginWindowSeconds,
      sessionTtlDays: config.sessionTtlDays,
    },
  })

  const server = httpServer((req, res) => {
    const reqUrl = req.url ?? '/'
    if (reqUrl === '/api' || reqUrl.startsWith('/api/') || reqUrl.startsWith('/api?')) {
      void apiHandler(req, res)
      return
    }
    const reqSecure = isSecureRequest(req, primaryProtocol, config.cookieSecure, config.trustProxy)
    serveStaticFile(distDir, req, res, reqSecure)
  })
  // 120s request timeout accommodates multi-photo field uploads & large A4 PDF generation on weak mobile networks
  server.requestTimeout = 120_000
  server.headersTimeout = 60_000
  server.keepAliveTimeout = 65_000
  server.listen(config.port, config.host)
  await once(server, 'listening')

  // Automatic permanent cleanup of trash older than TRASH_RETENTION_DAYS: once at startup, then every 24h.
  const trashCleaner = new TrashService(pool, storage, config.trashRetentionDays)
  let cleaning = false
  const runTrashCleanup = async () => {
    if (cleaning) return
    cleaning = true
    try {
      const result = await trashCleaner.purgeExpired()
      if (result.purged > 0) {
        console.info(`trash cleanup: permanently removed ${result.purged} item(s) and ${result.filesRemoved} file(s)`)
      }
    } catch (err) {
      console.error('trash cleanup failed', err)
    } finally {
      cleaning = false
    }
  }
  const startupCleanup = setTimeout(() => void runTrashCleanup(), 15_000)
  const cleanupTimer = setInterval(() => void runTrashCleanup(), 24 * 60 * 60 * 1000)
  startupCleanup.unref()
  cleanupTimer.unref()

  const close = async () => {
    clearTimeout(startupCleanup)
    clearInterval(cleanupTimer)
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await closePdfRenderer()
    await pool.end()
  }

  return { config, origin: config.appOrigin, close }
}
