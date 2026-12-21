// Zero-dependency browser ZIP generator for Rafid Export Bundles.
// Sets UTF-8 flag (0x0800) in BOTH Local & Central Directory headers and prepends UTF-8 BOM (\uFEFF)
// to `نصوص_تقارير_رافد.txt` so Arabic folder/file names and text open cleanly on Windows Explorer & Notepad.
import type { DailyVisitV2Payload } from '../../../../shared/dailyVisit'
import type { AttachmentRecord } from '../../../../shared/field'
import {
  formatSaudiSlashDate,
  generateVisitRafidText,
  getAttachmentsForSection,
  getRafidSections,
} from '../domain/dailyVisitState'

export interface ZipInputEntry {
  /** UTF-8 path inside ZIP using forward slashes (e.g. `اللياسة/اللياسة_01.jpg`) */
  path: string
  data: Uint8Array
}

// Precomputed standard IEEE 802.3 CRC-32 lookup table
const CRC_TABLE = new Uint32Array(256)
for (let i = 0; i < 256; i++) {
  let c = i
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }
  CRC_TABLE[i] = c >>> 0
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function dosDateTime(date = new Date()): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear())
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)
  return { dosTime, dosDate }
}

const UTF8_FLAG = 0x0800

export function buildUtf8ZipBlob(entries: readonly ZipInputEntry[]): Blob {
  const encoder = new TextEncoder()
  const { dosTime, dosDate } = dosDateTime()

  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.path)
    const data = entry.data
    const crc = crc32(data)
    const size = data.length

    // 1. Local File Header (30 bytes + filename)
    const local = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true) // Local file header signature
    lv.setUint16(4, 20, true) // Version needed to extract (2.0)
    lv.setUint16(6, UTF8_FLAG, true) // General purpose bit flag: UTF-8 (0x0800)
    lv.setUint16(8, 0, true) // Compression method: 0 (store)
    lv.setUint16(10, dosTime, true)
    lv.setUint16(12, dosDate, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, size, true)
    lv.setUint32(22, size, true)
    lv.setUint16(26, nameBytes.length, true)
    lv.setUint16(28, 0, true) // Extra field length
    local.set(nameBytes, 30)

    localParts.push(local, data)

    // 2. Central Directory File Header (46 bytes + filename)
    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true) // Central file header signature
    cv.setUint16(4, 20, true) // Version made by
    cv.setUint16(6, 20, true) // Version needed to extract
    cv.setUint16(8, UTF8_FLAG, true) // General purpose bit flag: UTF-8 (0x0800)
    cv.setUint16(10, 0, true) // Compression method: store
    cv.setUint16(12, dosTime, true)
    cv.setUint16(14, dosDate, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, size, true)
    cv.setUint32(24, size, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint16(30, 0, true) // Extra length
    cv.setUint16(32, 0, true) // Comment length
    cv.setUint16(34, 0, true) // Disk number start
    cv.setUint16(36, 0, true) // Internal file attributes
    cv.setUint32(38, 0, true) // External file attributes
    cv.setUint32(42, offset, true) // Relative offset of local header
    central.set(nameBytes, 46)

    centralParts.push(central)
    offset += local.length + size
  }

  const centralSize = centralParts.reduce((sum, p) => sum + p.length, 0)

  // 3. End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22)
  const ev = new DataView(eocd.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(4, 0, true)
  ev.setUint16(6, 0, true)
  ev.setUint16(8, entries.length, true)
  ev.setUint16(10, entries.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  ev.setUint16(20, 0, true)

  const allParts: BlobPart[] = [
    ...localParts.map((u) => new Uint8Array(u)),
    ...centralParts.map((u) => new Uint8Array(u)),
    new Uint8Array(eocd),
  ]
  return new Blob(allParts, { type: 'application/zip' })
}

function sanitizeZipSegment(name: string): string {
  return (
    name
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'قسم'
  )
}

function extFromMediaType(mediaType: string | undefined): string {
  if (mediaType === 'image/png') return 'png'
  if (mediaType === 'image/webp') return 'webp'
  return 'jpg'
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
}

export async function downloadRafidZipBundle(options: {
  mosqueName: string
  occurredAtIso: string
  supervisorName: string
  payload: DailyVisitV2Payload
  allAttachments: readonly AttachmentRecord[]
  onlySectionId?: string
  onProgress?: (text: string) => void
}): Promise<{ exportedPhotos: number; exportedSections: number }> {
  const rafidSections = getRafidSections(options.payload).filter((s) =>
    options.onlySectionId ? s.id === options.onlySectionId : true,
  )

  const entries: ZipInputEntry[] = []
  const encoder = new TextEncoder()

  // 1. Add UTF-8 BOM text report file so Windows Notepad displays Arabic cleanly
  const reportText = generateVisitRafidText({
    mosqueName: options.mosqueName,
    occurredAtIso: options.occurredAtIso,
    supervisorName: options.supervisorName,
    payload: options.payload,
    onlySectionId: options.onlySectionId,
  })
  const bomTextBytes = encoder.encode(`\uFEFF${reportText}\r\n`)
  entries.push({
    path: 'نصوص_تقارير_رافد.txt',
    data: bomTextBytes,
  })

  // 2. Fetch unique attachments once and duplicate cleanly into every linked Rafid section folder
  const bytesCache = new Map<string, Uint8Array>()
  const neededAttachments: AttachmentRecord[] = []
  const seenAtt = new Set<string>()

  for (const sec of rafidSections) {
    const secPhotos = getAttachmentsForSection(sec.id, options.allAttachments, options.payload.photoSections)
    for (const item of secPhotos) {
      if (!seenAtt.has(item.attachment.id)) {
        seenAtt.add(item.attachment.id)
        neededAttachments.push(item.attachment)
      }
    }
  }

  for (let i = 0; i < neededAttachments.length; i++) {
    const att = neededAttachments[i]!
    options.onProgress?.(`جارٍ تجهيز الصورة ${i + 1} من ${neededAttachments.length}…`)
    try {
      const resp = await fetch(`/api/attachments/${encodeURIComponent(att.id)}/content`, {
        credentials: 'same-origin',
      })
      if (!resp.ok) continue
      const buf = await resp.arrayBuffer()
      bytesCache.set(att.id, new Uint8Array(buf))
    } catch {
      // Skip unreachable photo cleanly without failing the whole bundle
    }
  }

  let exportedPhotos = 0
  let exportedSections = 0
  for (const sec of rafidSections) {
    const secPhotos = getAttachmentsForSection(sec.id, options.allAttachments, options.payload.photoSections)
    const folder = sanitizeZipSegment(sec.label)
    let secCount = 0
    for (const item of secPhotos) {
      const bytes = bytesCache.get(item.attachment.id)
      if (!bytes) continue
      secCount += 1
      exportedPhotos += 1
      const num = String(secCount).padStart(2, '0')
      const ext = extFromMediaType(item.attachment.mediaType)
      entries.push({
        path: `${folder}/${folder}_${num}.${ext}`,
        data: bytes,
      })
    }
    if (secCount > 0 || sec.note.trim()) {
      exportedSections += 1
    }
  }

  const blob = buildUtf8ZipBlob(entries)
  const datePart = formatSaudiSlashDate(options.occurredAtIso).replaceAll('/', '-')
  const scopePart = options.onlySectionId && rafidSections[0]
    ? `_${sanitizeZipSegment(rafidSections[0].label)}`
    : ''
  const mosquePart = sanitizeZipSegment(options.mosqueName).slice(0, 30)
  triggerBlobDownload(blob, `حزمة_رافد_${mosquePart}_${datePart}${scopePart}.zip`)

  return { exportedPhotos, exportedSections }
}
