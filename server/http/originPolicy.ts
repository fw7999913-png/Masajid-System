import type { IncomingMessage } from 'node:http'

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])
// Strict RFC 1035 DNS label: single subdomain segment using [a-z0-9-] only (no dots).
const DNS_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const WILDCARD_ORIGIN_RE = /^https:\/\/\*\.([^/:?#]+)(?::(\d+))?$/i

export type CompiledOriginRule =
  | { kind: 'exact'; origin: string; protocol: 'http:' | 'https:'; host: string }
  | { kind: 'wildcard'; protocol: 'https:'; baseDomain: string; port: string }

export interface OriginPolicy {
  readonly primaryOrigin: string
  readonly primaryProtocol: 'http:' | 'https:'
  readonly primaryHost: string
  readonly rules: readonly CompiledOriginRule[]
  isAllowedOrigin(candidateOrigin: string): boolean
}

export interface RequestOriginContext {
  readonly origin: string
  readonly protocol: 'http:' | 'https:'
  readonly host: string
  readonly isSecure: boolean
}

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase())
}

export function parseAllowedOriginsEnv(raw: string | undefined): string[] {
  if (!raw) return []
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
}

function normalizePort(portStr: string | undefined, protocol: 'http:' | 'https:'): string {
  if (!portStr) return ''
  const portNum = Number(portStr)
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    throw new Error(`Invalid port in ALLOWED_ORIGINS: ${portStr}`)
  }
  if ((protocol === 'https:' && portNum === 443) || (protocol === 'http:' && portNum === 80)) {
    return ''
  }
  return String(portNum)
}

function parseOriginRule(entry: string, allowHttpLan: boolean): CompiledOriginRule {
  const trimmed = entry.trim()
  if (trimmed.includes('*')) {
    const match = trimmed.match(WILDCARD_ORIGIN_RE)
    if (!match?.[1]) {
      throw new Error(`Invalid ALLOWED_ORIGINS wildcard pattern (only https://*.domain.tld is allowed): ${trimmed}`)
    }
    const baseDomain = match[1].toLowerCase()
    const labels = baseDomain.split('.')
    if (labels.length < 2 || !labels.every((label) => DNS_LABEL_RE.test(label))) {
      throw new Error(`Invalid ALLOWED_ORIGINS wildcard base domain: ${trimmed}`)
    }
    const port = normalizePort(match[2], 'https:')
    return { kind: 'wildcard', protocol: 'https:', baseDomain, port }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`Invalid ALLOWED_ORIGINS entry: ${trimmed}`)
  }
  if (parsed.origin !== trimmed) {
    throw new Error(`ALLOWED_ORIGINS entry must not include a path, query, or trailing slash: ${trimmed}`)
  }
  const allowHttp = isLoopbackHost(parsed.hostname) || allowHttpLan
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && allowHttp)) {
    throw new Error(`ALLOWED_ORIGINS entry must use HTTPS (or local loopback HTTP): ${trimmed}`)
  }
  return {
    kind: 'exact',
    origin: parsed.origin,
    protocol: parsed.protocol as 'http:' | 'https:',
    host: parsed.host,
  }
}

export function compileOriginPolicy(
  primaryOrigin: string,
  allowedOrigins: readonly string[] = [],
  allowHttpLan = false,
): OriginPolicy {
  let site: URL
  try {
    site = new URL(primaryOrigin)
  } catch {
    throw new Error('Expected an HTTPS origin or local loopback HTTP origin')
  }
  const allowHttp = isLoopbackHost(site.hostname) || allowHttpLan
  if (site.origin !== primaryOrigin || (site.protocol !== 'https:' && !(site.protocol === 'http:' && allowHttp))) {
    throw new Error('Expected an HTTPS origin or local loopback HTTP origin')
  }

  const rules: CompiledOriginRule[] = [
    {
      kind: 'exact',
      origin: site.origin,
      protocol: site.protocol as 'http:' | 'https:',
      host: site.host,
    },
  ]

  for (const entry of allowedOrigins) {
    const trimmed = entry.trim()
    if (!trimmed) continue
    rules.push(parseOriginRule(trimmed, allowHttpLan))
  }

  return {
    primaryOrigin: site.origin,
    primaryProtocol: site.protocol as 'http:' | 'https:',
    primaryHost: site.host,
    rules,
    isAllowedOrigin(candidateOrigin: string): boolean {
      let parsed: URL
      try {
        parsed = new URL(candidateOrigin)
      } catch {
        return false
      }
      if (parsed.origin !== candidateOrigin) return false
      const hostname = parsed.hostname.toLowerCase()
      return rules.some((rule) => {
        if (rule.kind === 'exact') return rule.origin === parsed.origin
        if (parsed.protocol !== 'https:' || parsed.port !== rule.port) return false
        const suffix = `.${rule.baseDomain}`
        if (!hostname.endsWith(suffix)) return false
        const subdomain = hostname.slice(0, -suffix.length)
        return DNS_LABEL_RE.test(subdomain)
      })
    },
  }
}

export function firstHeaderToken(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value.join(',') : value
  if (typeof raw !== 'string') return undefined
  for (const part of raw.split(',')) {
    const trimmed = part.trim()
    if (trimmed.length > 0) return trimmed
  }
  return undefined
}

export function resolveRequestProtocol(
  req: IncomingMessage,
  fallbackProtocol: 'http:' | 'https:',
  trustProxy: boolean,
): 'http:' | 'https:' | null {
  if (!trustProxy) return fallbackProtocol
  const forwardedProto = firstHeaderToken(req.headers['x-forwarded-proto'])?.toLowerCase()
  if (!forwardedProto) return fallbackProtocol
  if (forwardedProto === 'https') return 'https:'
  if (forwardedProto === 'http') return 'http:'
  return null
}

export function isSecureRequest(
  req: IncomingMessage,
  fallbackProtocol: 'http:' | 'https:',
  cookieSecure: boolean,
  trustProxy: boolean,
): boolean {
  if (cookieSecure) return true
  return resolveRequestProtocol(req, fallbackProtocol, trustProxy) === 'https:'
}

export function resolveRequestContext(
  req: IncomingMessage,
  policy: OriginPolicy,
  options: { cookieSecure: boolean; trustProxy: boolean },
): RequestOriginContext | null {
  const protocol = resolveRequestProtocol(req, policy.primaryProtocol, options.trustProxy)
  if (!protocol) return null

  const rawHost = options.trustProxy
    ? (firstHeaderToken(req.headers['x-forwarded-host']) ?? firstHeaderToken(req.headers.host))
    : (typeof req.headers.host === 'string' ? req.headers.host.trim() : undefined)

  if (!rawHost || /[\s/@?#\\]/.test(rawHost)) return null

  let parsed: URL
  try {
    parsed = new URL(`${protocol}//${rawHost}`)
  } catch {
    return null
  }

  if (parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    return null
  }

  const defaultPort = protocol === 'https:' ? '443' : '80'
  const lowerRawHost = rawHost.toLowerCase()
  if (lowerRawHost !== parsed.host && lowerRawHost !== `${parsed.hostname}:${defaultPort}`) {
    return null
  }

  return {
    origin: parsed.origin,
    protocol,
    host: parsed.host,
    isSecure: options.cookieSecure || protocol === 'https:',
  }
}

export function validateRequestOriginHeaders(
  req: IncomingMessage,
  context: RequestOriginContext,
  policy: OriginPolicy,
): boolean {
  if (!policy.isAllowedOrigin(context.origin)) return false

  const fetchSite = typeof req.headers['sec-fetch-site'] === 'string'
    ? req.headers['sec-fetch-site'].trim().toLowerCase()
    : undefined
  if (fetchSite === 'cross-site') return false

  const rawOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : undefined
  const method = (req.method ?? 'GET').toUpperCase()
  const isReadMethod = method === 'GET' || method === 'HEAD'

  if (rawOrigin !== undefined) {
    if (rawOrigin !== context.origin) return false
  } else if (!isReadMethod) {
    return false
  }

  const rawReferer = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : undefined
  if (rawReferer) {
    let refererUrl: URL
    try {
      refererUrl = new URL(rawReferer)
    } catch {
      return false
    }
    if (refererUrl.origin !== context.origin) return false
  }

  return true
}

export function extractClientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const forwardedIp = firstHeaderToken(req.headers['x-forwarded-for'])
    if (forwardedIp) return forwardedIp.slice(0, 128)
  }
  return req.socket.remoteAddress ?? 'local'
}
