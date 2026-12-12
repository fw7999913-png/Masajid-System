import { randomUUID } from 'node:crypto'
import type { AllowedImageMediaType } from '../../shared/field.ts'
import { ValidationError } from '../contracts/validation.ts'

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export class UnsupportedMediaError extends Error {}
export class PayloadTooLargeError extends Error {}

export function detectImageMediaType(data: Buffer): AllowedImageMediaType | undefined {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return 'image/jpeg'
  }
  if (data.length >= 8 && data.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return 'image/png'
  }
  if (
    data.length >= 12 &&
    data.subarray(0, 4).toString('ascii') === 'RIFF' &&
    data.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp'
  }
  return undefined
}

const extensionByMediaType: Record<AllowedImageMediaType, 'jpg' | 'png' | 'webp'> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

export function validateImageBuffer(
  data: Buffer,
  declaredMediaType?: string,
): { mediaType: AllowedImageMediaType; byteSize: number; extension: 'jpg' | 'png' | 'webp' } {
  if (data.length === 0) throw new ValidationError('Empty image file')
  if (data.length > MAX_IMAGE_BYTES) throw new PayloadTooLargeError('Image exceeds maximum allowed size')

  const detected = detectImageMediaType(data)
  if (!detected) throw new UnsupportedMediaError('Unsupported image format')

  if (declaredMediaType) {
    const normalized = declaredMediaType.split(';')[0]?.trim().toLowerCase()
    const mapped = normalized === 'image/jpg' ? 'image/jpeg' : normalized
    if (mapped && mapped !== 'application/octet-stream' && mapped !== detected) {
      throw new UnsupportedMediaError('Declared MIME type does not match file signature')
    }
  }

  return { mediaType: detected, byteSize: data.length, extension: extensionByMediaType[detected] }
}

export function createOpaqueStorageKey(extension: 'jpg' | 'png' | 'webp'): string {
  const id = randomUUID()
  return `${id.slice(0, 2)}/${id}.${extension}`
}

export function sanitizeFilename(raw: string | undefined): string | null {
  if (!raw) return null
  const cleaned = raw
    .replace(/^.*[\\/]/, '')
    .split('')
    .filter((ch) => {
      const code = ch.charCodeAt(0)
      return code >= 0x20 && code !== 0x7f
    })
    .join('')
    .trim()
  if (!cleaned) return null
  return cleaned.slice(0, 255)
}
