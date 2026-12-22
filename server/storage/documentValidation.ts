import { randomUUID } from 'node:crypto'
import type { AllowedDocumentMediaType } from '../../shared/workspace.ts'
import { MAX_REFERENCE_FILE_BYTES } from '../../shared/workspace.ts'
import { ValidationError } from '../contracts/validation.ts'
import { detectImageMediaType, PayloadTooLargeError, UnsupportedMediaError } from './imageValidation.ts'

export const MAX_DOCUMENT_BYTES = MAX_REFERENCE_FILE_BYTES

const PDF_SIGNATURE = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]) // %PDF-
const ZIP_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]) // PK.. (DOCX/XLSX OOXML)
const OLE2_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) // legacy DOC/XLS

export type DocumentExtension = 'jpg' | 'png' | 'webp' | 'pdf' | 'doc' | 'docx' | 'xls' | 'xlsx'

const extensionByMediaType: Record<AllowedDocumentMediaType, DocumentExtension> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
}

function fileExtensionLower(filename?: string | null): string {
  if (!filename) return ''
  const idx = filename.lastIndexOf('.')
  return idx >= 0 ? filename.slice(idx + 1).trim().toLowerCase() : ''
}

export function detectDocumentMediaType(
  data: Buffer,
  declaredMediaType?: string,
  filename?: string | null,
): AllowedDocumentMediaType | undefined {
  const img = detectImageMediaType(data)
  if (img) return img

  if (data.length >= 5 && data.subarray(0, 5).equals(PDF_SIGNATURE)) {
    return 'application/pdf'
  }

  const normalizedDeclared = declaredMediaType?.split(';')[0]?.trim().toLowerCase() ?? ''
  const ext = fileExtensionLower(filename)

  // Office Open XML (DOCX / XLSX) are ZIP archives containing word/ or xl/ entries
  if (data.length >= 4 && data.subarray(0, 4).equals(ZIP_SIGNATURE)) {
    const probe = data.subarray(0, Math.min(data.length, 65536)).toString('latin1')
    const looksDocx = probe.includes('word/') || ext === 'docx'
      || normalizedDeclared === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    const looksXlsx = probe.includes('xl/') || ext === 'xlsx'
      || normalizedDeclared === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    if (looksDocx && !looksXlsx) {
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    }
    if (looksXlsx && !looksDocx) {
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    }
    if (ext === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    if (ext === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  }

  // Legacy OLE2 Compound Binary Format (.doc / .xls)
  if (data.length >= 8 && data.subarray(0, 8).equals(OLE2_SIGNATURE)) {
    if (ext === 'xls' || normalizedDeclared === 'application/vnd.ms-excel') {
      return 'application/vnd.ms-excel'
    }
    if (ext === 'doc' || normalizedDeclared === 'application/msword') {
      return 'application/msword'
    }
  }

  return undefined
}

export class DocumentTooLargeError extends PayloadTooLargeError {}
export class UnsupportedDocumentError extends UnsupportedMediaError {}

export function validateDocumentBuffer(
  data: Buffer,
  declaredMediaType?: string,
  filename?: string | null,
): { mediaType: AllowedDocumentMediaType; byteSize: number; extension: DocumentExtension } {
  if (data.length === 0) throw new ValidationError('Empty document file')
  if (data.length > MAX_DOCUMENT_BYTES) {
    throw new DocumentTooLargeError('Document exceeds maximum allowed size (20 MB)')
  }

  const detected = detectDocumentMediaType(data, declaredMediaType, filename)
  if (!detected) {
    throw new UnsupportedDocumentError('Unsupported document format')
  }

  return {
    mediaType: detected,
    byteSize: data.length,
    extension: extensionByMediaType[detected],
  }
}

export function createOpaqueDocumentStorageKey(extension: DocumentExtension): string {
  const id = randomUUID()
  return `${id.slice(0, 2)}/${id}.${extension}`
}

export function buildUtf8ContentDisposition(
  filename: string | null | undefined,
  fallbackBase: string,
  extension: string,
  disposition: 'inline' | 'attachment' = 'attachment',
): string {
  const raw = (filename ?? '').trim() || `${fallbackBase}.${extension}`
  const safeName = raw.replace(/[\r\n"]/g, '_').slice(0, 200)
  const asciiFallback = safeName
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\;]/g, '_')
    .replace(/_+/g, '_')
    .trim() || `${fallbackBase}.${extension}`
  const encodedUtf8 = encodeURIComponent(safeName)
    .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`
}
