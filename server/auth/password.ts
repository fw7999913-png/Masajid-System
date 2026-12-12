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

const COMMON_WEAK_PASSWORDS = new Set([
  '1234567890',
  'password123',
  'password1234',
  'qwerty12345',
  'admin12345',
  'masajid123',
  'masajid1234',
  '0000000000',
  '1111111111',
])

export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string') return 'كلمة المرور غير صالحة.'
  if (password.length < 10) return 'يجب أن تتكون كلمة المرور من 10 أحرف على الأقل.'
  if (Buffer.byteLength(password) > 256) return 'كلمة المرور أطول من الحد المسموح (256 بايت).'
  if (!/[A-Za-z\u0600-\u06FF]/.test(password) || !/[0-9\u0660-\u0669]/.test(password)) {
    return 'يجب أن تحتوي كلمة المرور على حروف وأرقام معًا.'
  }
  if (COMMON_WEAK_PASSWORDS.has(password.trim().toLowerCase())) {
    return 'كلمة المرور شائعة وضعيفة جدًا. اختر كلمة مرور أقوى.'
  }
  return null
}

