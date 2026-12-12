import process from 'node:process'

const [major = 0, minor = 0] = process.versions.node.split('.').map(Number)
if (major !== 24 || minor < 7) {
  console.error(
    `Unsupported Node.js version: v${process.versions.node}. ` +
    'Masajid-System requires Node.js >=24.7.0 <25 (see .nvmrc, e.g. 24.22.1) for built-in crypto.argon2 support.',
  )
  process.exit(1)
}
