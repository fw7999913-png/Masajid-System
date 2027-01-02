import { argon2, randomBytes, timingSafeEqual } from 'node:crypto'

// Fixed, versioned parameters: 64 MiB, 3 iterations, one lane, 32-byte tag.
const prefix = '$argon2id$v=19$m=65536,t=3,p=1$'
function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2('argon2id', { message: password, nonce: salt, memory: 65536, passes: 3, parallelism: 1, tagLength: 32 },
      (error, tag) => error ? reject(error) : resolve(tag))
  })
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  const tag = await derive(password, salt)
  return prefix + salt.toString('base64') + '$' + tag.toString('base64')
}

export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  if (!encoded.startsWith(prefix)) throw new Error('Unsupported credential format')
  const [salt, tag] = encoded.slice(prefix.length).split('$')
  if (!salt || !tag) throw new Error('Invalid credential')
  return timingSafeEqual(await derive(password, Buffer.from(salt, 'base64')), Buffer.from(tag, 'base64'))
}

export const PIN_CODE_PATTERN = /^[0-9]{4}$/

export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string') return 'رمز الدخول (4 أرقام) غير صالح.'
  if (!PIN_CODE_PATTERN.test(password)) {
    return 'يجب أن يتكون رمز الدخول (4 أرقام) من 4 أرقام فقط (0-9).'
  }
  return null
}

