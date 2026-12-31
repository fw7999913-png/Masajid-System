// Client API for the Unified Core Approvals Engine (/api/approvals/*) with offline demo fallback.
import type {
  ApprovalListFilter,
  ApprovalRequestDetail,
  ApprovalRequestSummary,
  ApprovalSignerCandidate,
  ApprovalSlotInput,
  ApprovalSourceMediaType,
  ApprovalTemplateRecord,
  ApprovalTemplateSlot,
} from '../../../../shared/approvals'
import type { ModuleKey } from '../../../../shared/projects'
import { api, uploadBinaryEndpoint } from '../../../shared/lib/api'
import {
  DEMO_SIGNERS,
  demoGetApproval,
  demoListApprovals,
  demoListTemplates,
  demoReturnCurrent,
  demoSignCurrent,
} from './demoApprovals'

export interface UploadedApprovalSourceResponse {
  storageKey: string
  mediaType: ApprovalSourceMediaType
  filename: string
  byteSize: number
  pageCount: number
  pages: Array<{ width: number; height: number; rotation: number }>
}

export async function listApprovals(
  connected: boolean,
  options: { moduleKey?: ModuleKey; filter?: ApprovalListFilter; projectId?: string; q?: string } = {},
  signal?: AbortSignal,
): Promise<ApprovalRequestSummary[]> {
  if (!connected) {
    return demoListApprovals(options.moduleKey, options.filter ?? 'all', options.q ?? '')
  }
  const params = new URLSearchParams()
  if (options.moduleKey) params.set('moduleKey', options.moduleKey)
  if (options.filter && options.filter !== 'all') params.set('filter', options.filter)
  if (options.projectId) params.set('projectId', options.projectId)
  if (options.q?.trim()) params.set('q', options.q.trim())
  const qs = params.toString()
  return api<ApprovalRequestSummary[]>(`approvals${qs ? `?${qs}` : ''}`, 'GET', undefined, signal)
}

export async function listPendingMineApprovals(
  connected: boolean,
  signal?: AbortSignal,
): Promise<ApprovalRequestSummary[]> {
  if (!connected) {
    return demoListApprovals(undefined, 'mine')
  }
  return api<ApprovalRequestSummary[]>('approvals/pending-mine', 'GET', undefined, signal)
}

export async function getApprovalDetail(
  connected: boolean,
  requestId: string,
  signal?: AbortSignal,
): Promise<ApprovalRequestDetail> {
  if (!connected) {
    const found = demoGetApproval(requestId)
    if (!found) throw new Error('طلب الاعتماد غير موجود في بيانات المعاينة.')
    return found
  }
  return api<ApprovalRequestDetail>(`approvals/${encodeURIComponent(requestId)}`, 'GET', undefined, signal)
}

export async function listApprovalSigners(
  connected: boolean,
  signal?: AbortSignal,
): Promise<ApprovalSignerCandidate[]> {
  if (!connected) return [...DEMO_SIGNERS]
  return api<ApprovalSignerCandidate[]>('approvals/signers', 'GET', undefined, signal)
}

export async function listApprovalTemplates(
  connected: boolean,
  moduleKey: ModuleKey,
  signal?: AbortSignal,
): Promise<ApprovalTemplateRecord[]> {
  if (!connected) return demoListTemplates(moduleKey)
  return api<ApprovalTemplateRecord[]>(
    `approvals/templates?moduleKey=${encodeURIComponent(moduleKey)}`,
    'GET',
    undefined,
    signal,
  )
}

export async function createApprovalTemplate(
  moduleKey: ModuleKey,
  name: string,
  appendSignaturePage: boolean,
  slots: ApprovalTemplateSlot[],
): Promise<ApprovalTemplateRecord> {
  return api<ApprovalTemplateRecord>('approvals/templates', 'POST', {
    moduleKey,
    name,
    appendSignaturePage,
    slots,
  })
}

export async function uploadApprovalSource(
  moduleKey: ModuleKey,
  file: File,
): Promise<UploadedApprovalSourceResponse> {
  return uploadBinaryEndpoint<UploadedApprovalSourceResponse>(
    `approvals/upload-source?moduleKey=${encodeURIComponent(moduleKey)}`,
    file,
    {
      'Content-Type': file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/png'),
      'X-Filename': encodeURIComponent(file.name),
    },
  )
}

export async function createApprovalRequest(payload: {
  moduleKey: ModuleKey
  projectId?: string | null
  title: string
  description?: string
  sourceStorageKey: string
  sourceMediaType: ApprovalSourceMediaType
  sourceFilename: string
  sourceByteSize: number
  pageCount: number
  appendSignaturePage: boolean
  steps: ApprovalSlotInput[]
}): Promise<ApprovalRequestDetail> {
  return api<ApprovalRequestDetail>('approvals', 'POST', payload)
}

export async function updateApprovalRequest(
  requestId: string,
  payload: {
    title?: string
    description?: string
    projectId?: string | null
    sourceStorageKey?: string
    sourceMediaType?: ApprovalSourceMediaType
    sourceFilename?: string
    sourceByteSize?: number
    pageCount?: number
    appendSignaturePage?: boolean
    steps?: ApprovalSlotInput[]
  },
): Promise<ApprovalRequestDetail> {
  return api<ApprovalRequestDetail>(`approvals/${encodeURIComponent(requestId)}`, 'PATCH', payload)
}

export async function resubmitApprovalRequest(
  requestId: string,
  payload: { steps?: ApprovalSlotInput[]; appendSignaturePage?: boolean } = {},
): Promise<ApprovalRequestDetail> {
  return api<ApprovalRequestDetail>(`approvals/${encodeURIComponent(requestId)}/resubmit`, 'POST', payload)
}

export async function signApprovalStep(
  connected: boolean,
  requestId: string,
  payload: {
    useSavedSignature?: boolean
    liveSignatureBase64?: string
    liveSignatureMediaType?: string
    note?: string
    showStampMeta?: boolean
    applyOfficialStamp?: boolean
  },
): Promise<ApprovalRequestDetail> {
  if (!connected) {
    const updated = demoSignCurrent(requestId)
    if (!updated) throw new Error('تعذّر تنفيذ التوقيع في المعاينة.')
    return updated
  }
  return api<ApprovalRequestDetail>(`approvals/${encodeURIComponent(requestId)}/sign`, 'POST', payload)
}

export async function getOfficialStampStatus(
  connected: boolean,
  signal?: AbortSignal,
): Promise<import('../../../../shared/approvals').OfficialStampStatusResponse> {
  if (!connected) {
    return { stamp: null, canManage: false, canApply: false }
  }
  return api<import('../../../../shared/approvals').OfficialStampStatusResponse>(
    'approvals/official-stamp',
    'GET',
    undefined,
    signal,
  )
}

export async function uploadOfficialStamp(
  file: File | Blob,
  filename = 'official-association-stamp.png',
): Promise<import('../../../../shared/approvals').OfficialStampStatusResponse> {
  return uploadBinaryEndpoint<import('../../../../shared/approvals').OfficialStampStatusResponse>(
    'approvals/official-stamp',
    file,
    {
      'Content-Type': file.type || 'image/png',
      'X-Filename': encodeURIComponent(filename),
    },
  )
}

export async function archiveOfficialStamp(): Promise<void> {
  await api('approvals/official-stamp/archive', 'POST', {})
}

export function officialStampContentUrl(revision = 0): string {
  return `/api/approvals/official-stamp/content?v=${revision}`
}

export async function returnApprovalStep(
  connected: boolean,
  requestId: string,
  reason: string,
): Promise<ApprovalRequestDetail> {
  if (!connected) {
    const updated = demoReturnCurrent(requestId, reason)
    if (!updated) throw new Error('تعذّر تنفيذ الإعادة في المعاينة.')
    return updated
  }
  return api<ApprovalRequestDetail>(`approvals/${encodeURIComponent(requestId)}/return`, 'POST', { reason })
}

export async function rejectApprovalStep(
  requestId: string,
  reason: string,
): Promise<ApprovalRequestDetail> {
  return api<ApprovalRequestDetail>(`approvals/${encodeURIComponent(requestId)}/reject`, 'POST', { reason })
}

export function approvalSourceUrl(requestId: string): string {
  return `/api/approvals/${encodeURIComponent(requestId)}/source`
}

export function approvalStampedUrl(requestId: string, download = false): string {
  return `/api/approvals/${encodeURIComponent(requestId)}/stamped${download ? '?download=1' : ''}`
}

export function buildApprovalWhatsAppUrl(
  title: string,
  nextSignerName: string,
  requestId: string,
): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const directLink = `${origin}/approvals/${encodeURIComponent(requestId)}`
  const message = [
    `السلام عليكم أ. ${nextSignerName}،`,
    `تذكير لطيف: يوجد طلب اعتماد بانتظار توقيعك في نظام مساجد:`,
    `«${title}»`,
    `الرابط المباشر للتوقيع:`,
    directLink,
  ].join('\n')
  return `https://wa.me/?text=${encodeURIComponent(message)}`
}
