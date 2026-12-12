import { createServer as httpServer } from 'node:http'
import { once } from 'node:events'
import path from 'node:path'
import pg from 'pg'
import { createServer, preview } from 'vite'
import { createApi } from '../../server/http/api.ts'
import { assertRuntimeRole } from '../../server/data/session.ts'
import { closePdfRenderer } from '../../server/services/reports/pdfRenderer.ts'
import { LocalDiskStorageAdapter } from '../../server/storage/localStorage.ts'

export async function localWeb(runtimeURL, built, port, storageDir = path.resolve('.local-data/attachments')) {
  const host = '127.0.0.1'
  const pool = new pg.Pool({ connectionString: runtimeURL })
  const origin = 'http://' + host + ':' + port
  // Fail before accepting HTTP requests if given an owner or BYPASSRLS login.
  await assertRuntimeRole(pool).catch(async error => { await pool.end(); throw error })
  const storage = new LocalDiskStorageAdapter(storageDir)
  const api = httpServer(createApi(pool, origin, storage, { storageDir }))
  api.requestTimeout = 30000
  api.listen(0, host)
  await once(api, 'listening')
  const proxy = { '/api': { target: 'http://' + host + ':' + api.address().port, changeOrigin: false } }
  const config = { host, port, strictPort: true, proxy }
  let web
  const close = async () => {
    if (web) await web.close()
    api.closeAllConnections()
    await new Promise(resolve => api.close(resolve))
    await closePdfRenderer()
    await pool.end()
  }
  try {
    web = built ? await preview({ preview: config }) : await createServer({ server: config })
    if (!built) await web.listen()
    return { origin, close }
  } catch (error) { await close(); throw error }
}
