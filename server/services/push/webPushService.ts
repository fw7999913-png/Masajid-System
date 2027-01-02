// Zero-dependency Web Push Notification Service using native Node.js crypto
// Implements RFC 8292 (VAPID ES256) + RFC 8291 (aes128gcm content encoding) + PostgreSQL RLS storage.
import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign as cryptoSign,
  type JsonWebKey,
  type KeyObject,
} from 'node:crypto'
import type { Pool } from 'pg'
import { inputObject, ValidationError } from '../../contracts/validation.ts'
import { withActor, type TrustedSession } from '../../data/session.ts'

export interface PushNotificationPayload {
  title: string
  body: string
  url: string
  tag?: string
}

interface VapidKeyPair {
  publicKey: string
  privateKey: KeyObject
  subject: string
}

interface StoredPushSub {
  id: string
  userId: string
  endpoint: string
  p256dh: string
  auth: string
}

function toBase64Url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}

function fromBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/')
  const padLen = (4 - (normalized.length % 4)) % 4
  return Buffer.from(normalized + '='.repeat(padLen), 'base64')
}

function generateFreshVapidKeys(subject: string): {
  publicKey: string
  privateJwk: JsonWebKey
  subject: string
} {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const pubJwk = publicKey.export({ format: 'jwk' })
  const privJwk = privateKey.export({ format: 'jwk' })
  const xBuf = fromBase64Url(String(pubJwk.x ?? ''))
  const yBuf = fromBase64Url(String(pubJwk.y ?? ''))
  const uncompressedPub = Buffer.concat([Buffer.from([0x04]), xBuf, yBuf])
  return {
    publicKey: toBase64Url(uncompressedPub),
    privateJwk: privJwk,
    subject,
  }
}

function createVapidJwt(endpoint: string, vapid: VapidKeyPair): string {
  const url = new URL(endpoint)
  const audience = `${url.protocol}//${url.host}`
  const exp = Math.floor(Date.now() / 1000) + 12 * 60 * 60
  const header = toBase64Url(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' }), 'utf8'))
  const payload = toBase64Url(
    Buffer.from(JSON.stringify({ aud: audience, exp, sub: vapid.subject }), 'utf8'),
  )
  const signingInput = `${header}.${payload}`
  const signature = cryptoSign('sha256', Buffer.from(signingInput, 'utf8'), {
    key: vapid.privateKey,
    dsaEncoding: 'ieee-p1363',
  })
  return `${signingInput}.${toBase64Url(signature)}`
}

function encryptWebPushPayload(
  payloadJson: string,
  p256dhBase64Url: string,
  authBase64Url: string,
): Buffer {
  const uaPublic = fromBase64Url(p256dhBase64Url)
  const authSecret = fromBase64Url(authBase64Url)
  if (uaPublic.length !== 65 || uaPublic[0] !== 0x04) {
    throw new Error('Invalid subscriber p256dh public key')
  }
  if (authSecret.length < 12) {
    throw new Error('Invalid subscriber auth secret')
  }

  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const asPublic = ecdh.getPublicKey()
  const ecdhSecret = ecdh.computeSecret(uaPublic)

  const salt = randomBytes(16)

  // RFC 8291 §3.3 Key Derivation
  const ikmInfo = Buffer.concat([Buffer.from('WebPush: info\0', 'utf8'), uaPublic, asPublic])
  const ikm = Buffer.from(hkdfSync('sha256', ecdhSecret, authSecret, ikmInfo, 32))

  const cekInfo = Buffer.from('Content-Encoding: aes128gcm\0', 'utf8')
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, cekInfo, 16))

  const nonceInfo = Buffer.from('Content-Encoding: nonce\0', 'utf8')
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, nonceInfo, 12))

  // RFC 8188 record (plaintext + 0x02 final-record delimiter)
  const plaintext = Buffer.concat([Buffer.from(payloadJson, 'utf8'), Buffer.from([0x02])])
  const cipher = createCipheriv('aes-128-gcm', cek, nonce)
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const authTag = cipher.getAuthTag()

  // RFC 8188 content-coding header: salt(16) || rs(4 BE) || idlen(1) || asPublic(65)
  const rs = Buffer.alloc(4)
  rs.writeUInt32BE(4096, 0)
  const idLen = Buffer.from([asPublic.length])

  return Buffer.concat([salt, rs, idLen, asPublic, ciphertext, authTag])
}

function validatePushEndpoint(raw: unknown): string {
  if (typeof raw !== 'string') throw new ValidationError('endpoint: expected URL string')
  const trimmed = raw.trim()
  if (trimmed.length < 10 || trimmed.length > 2048) {
    throw new ValidationError('endpoint: invalid length')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new ValidationError('endpoint: invalid URL')
  }
  if (parsed.protocol !== 'https:') {
    throw new ValidationError('endpoint: must use HTTPS')
  }
  return trimmed
}

function validateKeyField(raw: unknown, field: string, minLen: number, maxLen: number): string {
  if (typeof raw !== 'string') throw new ValidationError(`${field}: expected string`)
  const trimmed = raw.trim()
  if (trimmed.length < minLen || trimmed.length > maxLen) {
    throw new ValidationError(`${field}: invalid length`)
  }
  return trimmed
}

export class WebPushService {
  private readonly pool: Pool
  private readonly defaultSubject: string
  private cachedVapid: VapidKeyPair | null = null

  constructor(pool: Pool, appOrigin = '') {
    this.pool = pool
    const envSubject = (process.env.VAPID_SUBJECT ?? '').trim()
    if (envSubject) {
      this.defaultSubject = envSubject
    } else if (appOrigin.startsWith('https://')) {
      this.defaultSubject = appOrigin
    } else {
      this.defaultSubject = 'mailto:notifications@masajid.local'
    }
  }

  private resolveEnvVapid(): VapidKeyPair | null {
    const pub = (process.env.VAPID_PUBLIC_KEY ?? '').trim()
    const priv = (process.env.VAPID_PRIVATE_KEY ?? '').trim()
    if (!pub || !priv) return null
    try {
      const pubBytes = fromBase64Url(pub)
      if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) return null
      const x = toBase64Url(pubBytes.subarray(1, 33))
      const y = toBase64Url(pubBytes.subarray(33, 65))
      const privateKey = createPrivateKey({
        key: { kty: 'EC', crv: 'P-256', x, y, d: priv },
        format: 'jwk',
      })
      return { publicKey: pub, privateKey, subject: this.defaultSubject }
    } catch {
      return null
    }
  }

  async getVapidKeyPair(session: TrustedSession): Promise<VapidKeyPair> {
    if (this.cachedVapid) return this.cachedVapid
    const fromEnv = this.resolveEnvVapid()
    if (fromEnv) {
      this.cachedVapid = fromEnv
      return fromEnv
    }

    const fresh = generateFreshVapidKeys(this.defaultSubject)
    const stored = await withActor(this.pool, session, async (db) => {
      const res = await db.query<{
        publicKey: string
        privateKeyJwk: JsonWebKey
        subject: string
      }>(
        `SELECT public_key AS "publicKey", private_key_jwk AS "privateKeyJwk", subject
         FROM internal.get_or_init_push_vapid($1, $2::jsonb, $3)`,
        [fresh.publicKey, JSON.stringify(fresh.privateJwk), fresh.subject],
      )
      return res.rows[0]!
    })

    const privateKey = createPrivateKey({
      key: stored.privateKeyJwk,
      format: 'jwk',
    })
    this.cachedVapid = {
      publicKey: stored.publicKey,
      privateKey,
      subject: stored.subject,
    }
    return this.cachedVapid
  }

  async getPublicKey(session: TrustedSession): Promise<{ publicKey: string }> {
    const vapid = await this.getVapidKeyPair(session)
    return { publicKey: vapid.publicKey }
  }

  async saveSubscription(
    session: TrustedSession,
    rawBody: unknown,
    userAgent = '',
  ): Promise<{ subscribed: true }> {
    const body = inputObject(rawBody, ['endpoint', 'keys'])
    const endpoint = validatePushEndpoint(body.endpoint)
    const keys = inputObject(body.keys, ['p256dh', 'auth'])
    const p256dh = validateKeyField(keys.p256dh, 'keys.p256dh', 32, 512)
    const auth = validateKeyField(keys.auth, 'keys.auth', 8, 256)
    const safeUa = userAgent.trim().slice(0, 400)

    await withActor(this.pool, session, async (db) => {
      await db.query(
        `INSERT INTO app.push_subscriptions(endpoint, p256dh, auth, user_agent)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, endpoint) WHERE archived_at IS NULL
         DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, user_agent = EXCLUDED.user_agent`,
        [endpoint, p256dh, auth, safeUa],
      )
    })
    return { subscribed: true }
  }

  async removeSubscription(session: TrustedSession, rawBody: unknown): Promise<void> {
    const body = inputObject(rawBody ?? {}, ['endpoint'])
    const endpoint = typeof body.endpoint === 'string' && body.endpoint.trim() ? body.endpoint.trim() : null
    await withActor(this.pool, session, async (db) => {
      if (endpoint) {
        await db.query(
          `UPDATE app.push_subscriptions
           SET archived_at = clock_timestamp()
           WHERE user_id = internal.actor() AND endpoint = $1 AND archived_at IS NULL`,
          [endpoint],
        )
      } else {
        await db.query(
          `UPDATE app.push_subscriptions
           SET archived_at = clock_timestamp()
           WHERE user_id = internal.actor() AND archived_at IS NULL`,
        )
      }
    })
  }

  async notifyUsers(
    session: TrustedSession,
    userIds: readonly string[],
    payload: PushNotificationPayload,
  ): Promise<void> {
    const uniqueIds = Array.from(new Set(userIds.filter(Boolean)))
    if (uniqueIds.length === 0) return

    let vapid: VapidKeyPair
    let subs: StoredPushSub[]
    try {
      vapid = await this.getVapidKeyPair(session)
      subs = await withActor(this.pool, session, async (db) => {
        const res = await db.query<StoredPushSub>(
          `SELECT id, user_id AS "userId", endpoint, p256dh, auth
           FROM internal.list_user_push_subscriptions($1::uuid[])`,
          [uniqueIds],
        )
        return res.rows
      })
    } catch {
      return
    }

    if (subs.length === 0) return
    const payloadJson = JSON.stringify(payload)

    await Promise.allSettled(
      subs.map(async (sub) => {
        try {
          const encrypted = encryptWebPushPayload(payloadJson, sub.p256dh, sub.auth)
          const jwt = createVapidJwt(sub.endpoint, vapid)
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), 6000)
          try {
            const response = await fetch(sub.endpoint, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/octet-stream',
                'Content-Encoding': 'aes128gcm',
                TTL: '86400',
                Urgency: 'high',
                Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
              },
              body: new Uint8Array(encrypted),
              signal: controller.signal,
            })
            if (response.status === 404 || response.status === 410) {
              await withActor(this.pool, session, async (db) => {
                await db.query('SELECT internal.deactivate_push_subscription($1)', [sub.endpoint])
              }).catch(() => {})
            }
          } finally {
            clearTimeout(timer)
          }
        } catch {
          // Never propagate push network errors to core approval workflow
        }
      }),
    )
  }
}
