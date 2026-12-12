#!/usr/bin/env node
// Incremental PC Archive Sync CLI for Masajid-System (Windows / macOS / Linux).
// Zero external dependencies — uses Node built-in fetch, fs, path, and readline.
// Pulls only authorized projects for the signed-in supervisor, keeps files strictly
// isolated per mosque/project ID, and skips unchanged files via .masajid-sync-state.json.
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'

function parseArgs(argv) {
  const args = {
    url: process.env.MASAJID_SYNC_URL || 'http://127.0.0.1:5173',
    dir: process.env.MASAJID_SYNC_DIR || path.resolve('.local-data/pc-archive'),
    login: process.env.MASAJID_SYNC_LOGIN || '',
    password: process.env.MASAJID_SYNC_PASSWORD || '',
    project: process.env.MASAJID_SYNC_PROJECT || '',
    scope: process.env.MASAJID_SYNC_SCOPE || 'assigned',
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--help' || token === '-h') args.help = true
    else if (token === '--url' && argv[i + 1]) args.url = argv[++i]
    else if (token === '--dir' && argv[i + 1]) args.dir = path.resolve(argv[++i])
    else if (token === '--login' && argv[i + 1]) args.login = argv[++i]
    else if (token === '--password' && argv[i + 1]) args.password = argv[++i]
    else if (token === '--project' && argv[i + 1]) args.project = argv[++i]
    else if (token === '--scope' && argv[i + 1]) args.scope = argv[++i]
  }
  return args
}

function safeResolve(baseDir, relPath) {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!normalized || normalized.includes('..')) {
    throw new Error(`Unsafe archive path rejected: ${relPath}`)
  }
  const full = path.resolve(baseDir, normalized)
  const resolvedBase = path.resolve(baseDir)
  if (full !== resolvedBase && !full.startsWith(resolvedBase + path.sep)) {
    throw new Error(`Path escapes sync directory: ${relPath}`)
  }
  return full
}

function loadState(stateFile) {
  if (!existsSync(stateFile)) return { version: 1, files: {}, lastSyncedAt: null }
  try {
    const parsed = JSON.parse(readFileSync(stateFile, 'utf8'))
    if (parsed && typeof parsed === 'object' && parsed.files && typeof parsed.files === 'object') {
      return parsed
    }
  } catch {
    // Corrupted state file: safely rebuild incrementally.
  }
  return { version: 1, files: {}, lastSyncedAt: null }
}

function writeAtomic(targetPath, data) {
  mkdirSync(path.dirname(targetPath), { recursive: true })
  const tmpPath = `${targetPath}.masajid-tmp-${process.pid}-${Date.now()}`
  try {
    writeFileSync(tmpPath, data)
    renameSync(tmpPath, targetPath)
  } catch (err) {
    try { unlinkSync(tmpPath) } catch { /* ignore */ }
    throw err
  }
}

export async function runPcSync(options) {
  const origin = new URL(options.url).origin
  const targetDir = path.resolve(options.dir)
  mkdirSync(targetDir, { recursive: true })

  // 1. Authenticate via session cookie (cookie stays in memory only — never written to disk).
  const loginRes = await fetch(`${origin}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ login: options.login, password: options.password }),
  })
  if (!loginRes.ok) {
    const body = await loginRes.json().catch(() => null)
    throw new Error(body?.message || `فشل تسجيل الدخول (HTTP ${loginRes.status})`)
  }
  const setCookie = loginRes.headers.get('set-cookie')
  if (!setCookie) throw new Error('لم يُرجع الخادم جلسة صالحة.')
  const cookie = setCookie.split(';')[0]

  const stateFile = path.join(targetDir, '.masajid-sync-state.json')
  const state = loadState(stateFile)
  let downloaded = 0
  let skipped = 0
  let failed = 0
  let projectCount = 0

  try {
    const params = new URLSearchParams()
    params.set('scope', options.scope === 'all' ? 'all' : 'assigned')
    if (options.project) params.set('projectId', options.project)

    const manifestRes = await fetch(`${origin}/api/sync/manifest?${params.toString()}`, {
      headers: { Cookie: cookie },
    })
    if (!manifestRes.ok) {
      const body = await manifestRes.json().catch(() => null)
      throw new Error(body?.message || `تعذّر جلب فهرس المزامنة (HTTP ${manifestRes.status})`)
    }
    const manifest = await manifestRes.json()
    projectCount += manifest.projects.length

    for (const proj of manifest.projects) {
      const projectBase = safeResolve(targetDir, proj.folderName)
      mkdirSync(projectBase, { recursive: true })

      for (const file of proj.files) {
        const key = `${proj.folderName}/${file.relativePath}`
        const destPath = safeResolve(projectBase, file.relativePath)

        // Incremental skip: if revisionKey matches AND file still exists locally, skip re-downloading.
        if (state.files[key] === file.revisionKey && existsSync(destPath)) {
          skipped += 1
          continue
        }

        try {
          const res = await fetch(`${origin}${file.downloadPath}`, {
            headers: { Cookie: cookie },
          })
          if (!res.ok) {
            failed += 1
            continue
          }
          const buf = Buffer.from(await res.arrayBuffer())
          writeAtomic(destPath, buf)
          state.files[key] = file.revisionKey
          downloaded += 1
        } catch {
          failed += 1
        }
      }

      // Write/update per-project index snapshot cleanly.
      const indexPath = safeResolve(projectBase, '00-ملخص-المشروع/sync-index.json')
      writeAtomic(
        indexPath,
        JSON.stringify(
          {
            syncedAt: new Date().toISOString(),
            projectId: proj.projectId,
            mosqueName: proj.mosqueName,
            projectName: proj.projectName,
            fileCount: proj.files.length,
          },
          null,
          2,
        ),
      )
    }

    state.lastSyncedAt = new Date().toISOString()
    state.userName = manifest.userName
    writeAtomic(stateFile, JSON.stringify(state, null, 2))
  } finally {
    await fetch(`${origin}/api/logout`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' },
      body: '{}',
    }).catch(() => {})
  }

  return { targetDir, projectCount, downloaded, skipped, failed, stateFile }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.help) {
    console.log(`
أداة المزامنة المحلية التزايدية — نظام مساجد (جمعية عمارة بيوت الله)

الاستخدام:
  npm run sync:pc -- --url http://127.0.0.1:5173 --dir ./أرشيف-المساجد --login <اسم_الدخول>

الخيارات:
  --url <العنوان>       عنوان خادم مساجد (الافتراضي: http://127.0.0.1:5173)
  --dir <المجلد>        مجلد الأرشيف على الكمبيوتر (الافتراضي: .local-data/pc-archive)
  --login <الاسم>       اسم دخول المشرف (أو MASAJID_SYNC_LOGIN)
  --password <السر>     كلمة المرور (أو MASAJID_SYNC_PASSWORD أو إدخال تفاعلي)
  --project <معرّف>     مزامنة مشروع واحد محدد فقط (اختياري)
  --scope assigned|all  نطاق المزامنة: assigned (مشاريعي فقط — افتراضي) أو all
`)
    return
  }

  if (!args.login || !args.password) {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    try {
      if (!args.login) args.login = (await rl.question('اسم الدخول: ')).trim()
      if (!args.password) args.password = (await rl.question('كلمة المرور: ')).trim()
    } finally {
      rl.close()
    }
  }

  if (!args.login || !args.password) {
    console.error('يلزم إدخال اسم الدخول وكلمة المرور لإتمام المزامنة.')
    process.exitCode = 1
    return
  }

  console.log(`بدء المزامنة التزايدية من ${args.url} إلى ${args.dir} ...`)
  const summary = await runPcSync(args)
  console.log(
    `اكتملت المزامنة بنجاح: ${summary.projectCount} مشروع | تم تنزيل ${summary.downloaded} ملف جديد/محدّث | تخطي ${summary.skipped} ملف دون تغيير | إخفاقات: ${summary.failed}`,
  )
  console.log(`مجلد الأرشيف: ${summary.targetDir}`)
  if (summary.failed > 0) process.exitCode = 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('تعذّرت المزامنة:', err instanceof Error ? err.message : String(err))
    process.exitCode = 1
  })
}
