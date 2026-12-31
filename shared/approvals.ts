import type { ModuleAccessMap, ModuleKey } from './projects.ts'

export type ApprovalStatus = 'draft' | 'pending' | 'approved' | 'returned' | 'rejected'
export type ApprovalStepStatus = 'waiting' | 'active' | 'approved' | 'returned' | 'rejected' | 'invalidated'
export type ApprovalListFilter = 'all' | 'mine' | 'pending' | 'approved' | 'returned'
export type ApprovalSignatureSource = 'saved' | 'live'
export type ApprovalSourceMediaType = 'application/pdf' | 'image/png' | 'image/jpeg' | 'image/webp'

export interface ApprovalSlotInput {
  stepOrder: number
  signerUserId: string
  signerRoleLabel?: string
  coordPage: number
  coordXPct: number
  coordYPct: number
  boxWPct?: number
  boxHPct?: number
}

export interface ApprovalStepRecord {
  id: string
  requestId: string
  cycleNumber: number
  stepOrder: number
  signerUserId: string
  signerName: string
  signerRoleLabel: string
  status: ApprovalStepStatus
  coordPage: number
  coordXPct: number
  coordYPct: number
  boxWPct: number
  boxHPct: number
  signatureSource: ApprovalSignatureSource | null
  showStampMeta?: boolean
  applyOfficialStamp?: boolean
  actionNote: string | null
  actedAt: string | null
}

export interface OfficialStampInfo {
  originalFilename: string
  mediaType: string
  byteSize: number
  updatedAt: string
}

export interface OfficialStampStatusResponse {
  stamp: OfficialStampInfo | null
  canManage: boolean
  canApply: boolean
}

export interface ApprovalRequestSummary {
  id: string
  moduleKey: ModuleKey
  projectId: string | null
  projectName: string | null
  title: string
  description: string
  status: ApprovalStatus
  sourceMediaType: ApprovalSourceMediaType
  sourceFilename: string
  sourceByteSize: number
  pageCount: number
  hasStampedFile: boolean
  appendSignaturePage: boolean
  verificationCode: string | null
  lockedAt: string | null
  returnReason: string | null
  rejectionReason: string | null
  cycleNumber: number
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
  totalSteps: number
  approvedSteps: number
  currentStepOrder: number | null
  currentSignerId: string | null
  currentSignerName: string | null
  isMyTurn: boolean
}

export interface ApprovalRequestDetail extends ApprovalRequestSummary {
  steps: ApprovalStepRecord[]
  previousCycleSteps: ApprovalStepRecord[]
  canSignNow: boolean
  canEdit: boolean
  canResubmit: boolean
  canArchive: boolean
}

export interface ApprovalTemplateSlot {
  stepOrder: number
  signerUserId?: string | null
  signerRoleLabel: string
  coordPage: number
  coordXPct: number
  coordYPct: number
  boxWPct: number
  boxHPct: number
}

export interface ApprovalTemplateRecord {
  id: string
  moduleKey: ModuleKey
  name: string
  appendSignaturePage: boolean
  slots: ApprovalTemplateSlot[]
  createdBy: string
  createdByName: string
  createdAt: string
  updatedAt: string
}

export interface ApprovalSignerCandidate {
  id: string
  name: string
  isAdmin: boolean
  moduleAccess: ModuleAccessMap
}

export interface ApprovalVerificationResult {
  id: string
  moduleKey: ModuleKey
  title: string
  status: ApprovalStatus
  verificationCode: string
  lockedAt: string
  createdByName: string
  signers: Array<{
    stepOrder: number
    signerName: string
    signerRoleLabel: string
    status: ApprovalStepStatus
    actedAt: string | null
  }>
}
