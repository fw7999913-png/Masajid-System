import './check-node.mjs'
import { once } from 'node:events'
import { initializeAccounts } from './accounts.mjs'
import { localDatabase } from './database.mjs'
import { localWeb } from './web.mjs'

const mode = process.argv[2] ?? 'dev'
if (!['dev','preview','account'].includes(mode)) throw new Error('Unknown development mode')
const db = await localDatabase(true)
const newAccount = mode === 'account' ? { login: process.argv[3] ?? '', name: process.argv[4] } : undefined
const { sample, account } = await initializeAccounts(db.ownerURL, newAccount)
for (const entry of account ? [account] : sample?.accounts ?? []) {
  console.log('Local development login:', entry.login, '  Password:', entry.password)
}
if (mode !== 'account') {
  const built = mode === 'preview'
  const web = await localWeb(db.runtimeURL, built, built ? 4173 : 5173)
  try {
    console.log('Masajid local:', web.origin)
    await Promise.race([once(process, 'SIGINT'), once(process, 'SIGTERM')])
  } finally { await web.close() }
}
