// Zero-dependency UTF-8 ZIP archive builder (Windows / macOS / Linux compatible)
// using Node built-in zlib + CRC32 with General Purpose Bit 11 (UTF-8 filenames).
import { deflateRawSync } from 'node:zlib'

export interface ZipEntryInput {
  path: string
  data: Buffer | string
  store?: boolean
  mtime?: Date
}

const crcTable = new Uint32Array(256)
for (let n = 0; n < 256; n += 1) {
  let c = n
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  crcTable[n] = c >>> 0
}

export function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()))
  const month = date.getUTCMonth() + 1
  const day = date.getUTCDate()
  const hours = date.getUTCHours()
  const minutes = date.getUTCMinutes()
  const seconds = Math.floor(date.getUTCSeconds() / 2)
  const dosTime = (hours << 11) | (minutes << 5) | seconds
  const dosDate = ((year - 1980) << 9) | (month << 5) | day
  return { dosTime, dosDate }
}

const ALREADY_COMPRESSED_EXT = /\.(?:png|jpe?g|webp|pdf|xlsx|zip|gz)$/i

/**
 * Sanitize a single Arabic/Latin folder or filename segment for safe cross-platform extraction
 * (Windows, macOS, Linux) without ever introducing path traversal or forbidden characters.
 */
export function sanitizeArchiveSegment(raw: string, fallback = 'item', maxLength = 60): string {
  const withoutControls = Array.from(raw, (ch) => {
    const code = ch.charCodeAt(0)
    return code < 32 || code === 127 ? ' ' : ch
  }).join('')
  const cleaned = withoutControls
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\.+$/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .trim()
  if (!cleaned || cleaned === '.' || cleaned === '..') return fallback
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength).replace(/-+$/g, '') || fallback : cleaned
}

export function buildZipArchive(entries: readonly ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  const seenPaths = new Set<string>()
  let offset = 0

  for (const entry of entries) {
    const normalizedPath = entry.path.replace(/\\/g, '/').replace(/^\/+/, '')
    if (!normalizedPath || normalizedPath.includes('..') || seenPaths.has(normalizedPath)) continue
    seenPaths.add(normalizedPath)

    const nameBuf = Buffer.from(normalizedPath, 'utf8')
    const rawBuf = typeof entry.data === 'string' ? Buffer.from(entry.data, 'utf8') : entry.data
    const useStore = entry.store === true || ALREADY_COMPRESSED_EXT.test(normalizedPath) || rawBuf.length < 64
    const compBuf = useStore ? rawBuf : deflateRawSync(rawBuf, { level: 6 })
    const method = useStore ? 0 : 8
    const crc = crc32(rawBuf)
    const { dosTime, dosDate } = toDosTimeDate(entry.mtime ?? new Date())
    const utf8Flag = 0x0800 // Bit 11: EFS UTF-8 filename encoding

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4) // version needed 2.0
    local.writeUInt16LE(utf8Flag, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(dosTime, 10)
    local.writeUInt16LE(dosDate, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compBuf.length, 18)
    local.writeUInt32LE(rawBuf.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)

    localParts.push(local, nameBuf, compBuf)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(0x0314, 4) // Unix + ZIP 2.0
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(utf8Flag, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(dosTime, 12)
    central.writeUInt16LE(dosDate, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(compBuf.length, 20)
    central.writeUInt32LE(rawBuf.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0x81a40000, 38) // -rw-r--r--
    central.writeUInt32LE(offset, 42)

    centralParts.push(central, nameBuf)
    offset += local.length + nameBuf.length + compBuf.length
  }

  const centralBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(seenPaths.size, 8)
  eocd.writeUInt16LE(seenPaths.size, 10)
  eocd.writeUInt32LE(centralBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralBuf, eocd])
}
