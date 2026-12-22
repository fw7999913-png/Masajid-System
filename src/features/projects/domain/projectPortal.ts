import {
  getV17FormWeight,
  getV17PortalStage,
  isDefaultMultiBatchForm,
  V17_TOTAL_WEIGHT,
} from '../../../../shared/engineeringFormsCatalog'
import type { EngineeringFormCategoryCode } from '../../../../shared/forms'
import type { ProjectStatus } from '../../../../shared/projects'
import type { Project } from './project'

export type PortalProjectStatus = 'active' | 'delayed' | 'completed' | 'planned'
export type PortalStatusFilter = 'all' | PortalProjectStatus

export type ConstructionStageIndex = 1 | 2 | 3 | 4 | 5 | 6

export interface ConstructionStageDefinition {
  readonly index: ConstructionStageIndex
  readonly key: string
  readonly label: string
  readonly shortLabel: string
}

export const CONSTRUCTION_STAGES: readonly ConstructionStageDefinition[] = [
  { index: 1, key: 'prep_foundations', label: 'التجهيز والأساسات', shortLabel: 'الأساسات' },
  { index: 2, key: 'structure_masonry', label: 'الهيكل والعظم', shortLabel: 'العظم' },
  { index: 3, key: 'mep_insulation', label: 'التأسيسات', shortLabel: 'التأسيسات' },
  { index: 4, key: 'finishing', label: 'التشطيبات', shortLabel: 'التشطيبات' },
  { index: 5, key: 'systems_equipment', label: 'التجهيزات والأنظمة', shortLabel: 'التجهيزات' },
  { index: 6, key: 'handover', label: 'الاستلام والتسليم', shortLabel: 'الاستلام' },
] as const

export interface WeightedFormTemplateLike {
  readonly id: string
  readonly code?: string
  readonly formNumber?: number
  readonly categoryCode?: EngineeringFormCategoryCode
  readonly portalStage?: ConstructionStageIndex
  readonly weight?: number
}

export interface FormSubmissionStageLike {
  readonly templateId: string
  readonly templateCode?: string
  readonly status: 'draft' | 'completed'
  readonly itemCompletionRatio?: number
  readonly itemClosed?: boolean
  readonly totalBatches?: number
}

export interface ProjectPortalSummary {
  displayStatus: PortalProjectStatus
  statusLabel: string
  completionPercent: number
  completionMode: 'auto' | 'manual'
  stageBars: ConstructionStageIndex
  stageLabel: string
  stageShortLabel: string
  photosCount: number
  openObservationsCount: number
  overdueObservationsCount: number
  completedFormsCount: number
}

export interface PortalKpis {
  total: number
  inProgressCount: number
  avgCompletionPercent: number
  overdueNotesCount: number
  counts: Record<PortalProjectStatus, number>
  hasPlanned: boolean
}

export const TOTAL_ENGINEERING_FORMS = 41

export const PORTAL_STATUS_LABELS: Record<PortalProjectStatus, string> = {
  active: 'نشط',
  delayed: 'متأخر',
  completed: 'مكتمل',
  planned: 'مخطط',
}

export function getStageDefinition(index: ConstructionStageIndex): ConstructionStageDefinition {
  return CONSTRUCTION_STAGES[index - 1] ?? CONSTRUCTION_STAGES[0]!
}

export function stageIndexForTemplate(template: {
  code?: string
  formNumber?: number
  categoryCode?: EngineeringFormCategoryCode
  portalStage?: ConstructionStageIndex
}): ConstructionStageIndex {
  if (template.portalStage && template.portalStage >= 1 && template.portalStage <= 6) {
    return template.portalStage
  }
  const fromCatalog = getV17PortalStage(template.code)
  if (fromCatalog) return fromCatalog

  const num = template.formNumber ?? 0
  if (num >= 41) return 6
  if (num === 40) return 5
  if (template.categoryCode === 'finishing') return 4
  if (template.categoryCode === 'mep_insulation') return 3
  if (template.categoryCode === 'structure_masonry') return 2
  if (template.categoryCode === 'prep_foundations') return 1
  if (num >= 20) return 4
  if (num >= 15) return 3
  if (num >= 7) return 2
  return 1
}

/**
 * Automatically advances to the highest construction stage (1..6) that has a completed or in-progress (draft) form submission.
 * When the project status is completed or archived, returns stage 6.
 */
export function resolveConstructionStageFromForms(
  status: ProjectStatus | undefined,
  templates: readonly WeightedFormTemplateLike[],
  submissions: readonly FormSubmissionStageLike[],
): ConstructionStageIndex {
  if (status === 'completed' || status === 'archived') return 6
  if (submissions.length === 0) return 1

  const templateMap = new Map<string, WeightedFormTemplateLike>()
  for (const tpl of templates) templateMap.set(tpl.id, tpl)

  let highest: ConstructionStageIndex = 1
  for (const sub of submissions) {
    const tpl = templateMap.get(sub.templateId)
    const idx = tpl
      ? stageIndexForTemplate(tpl)
      : (getV17PortalStage(sub.templateCode) ?? 1)
    if (idx > highest) highest = idx
  }
  return highest
}

/**
 * Hybrid weighted completion calculator shared across Association Portal, Sidebar, and Project Home.
 * Uses each form's real V17 engineering weight (total = 100%) with full support for manual supervisor override.
 */
export function calculateHybridCompletion(options: {
  status: ProjectStatus | undefined
  manualPercent?: number | null
  templates?: readonly WeightedFormTemplateLike[]
  submissions?: readonly FormSubmissionStageLike[]
  completedTemplatesCount?: number
  draftTemplatesCount?: number
  completedWeight?: number
  draftWeight?: number
}): { percent: number; mode: 'auto' | 'manual' } {
  if (typeof options.manualPercent === 'number' && !Number.isNaN(options.manualPercent)) {
    return {
      percent: Math.max(0, Math.min(100, Math.round(options.manualPercent))),
      mode: 'manual',
    }
  }

  if (options.status === 'completed' || options.status === 'archived') {
    return { percent: 100, mode: 'auto' }
  }

  if (options.templates && options.templates.length > 0 && options.submissions) {
    const completedIds = new Set<string>()
    const draftRatioById = new Map<string, number>()

    for (const sub of options.submissions) {
      const isMultiBatch = isDefaultMultiBatchForm(sub.templateCode) || (sub.totalBatches ?? 1) > 1
      const isEffectivelyClosed = isMultiBatch
        ? sub.itemClosed === true || (sub.itemClosed === undefined && sub.status === 'completed')
        : sub.itemClosed === true || sub.status === 'completed'

      if (isEffectivelyClosed) {
        completedIds.add(sub.templateId)
      } else {
        const ratio =
          typeof sub.itemCompletionRatio === 'number' && Number.isFinite(sub.itemCompletionRatio)
            ? Math.max(0, Math.min(1, sub.itemCompletionRatio))
            : 0.35
        const prev = draftRatioById.get(sub.templateId) ?? 0
        if (ratio > prev) draftRatioById.set(sub.templateId, ratio)
      }
    }

    let totalWeight = 0
    let earnedWeight = 0
    for (const tpl of options.templates) {
      const catalogWeight = getV17FormWeight(tpl.code)
      const w =
        typeof tpl.weight === 'number' && tpl.weight > 0
          ? tpl.weight
          : catalogWeight > 0
            ? catalogWeight
            : 1
      totalWeight += w
      if (completedIds.has(tpl.id)) {
        earnedWeight += w
      } else if (draftRatioById.has(tpl.id)) {
        earnedWeight += w * (draftRatioById.get(tpl.id) ?? 0)
      }
    }

    const denom = totalWeight > 0 ? totalWeight : V17_TOTAL_WEIGHT
    if (earnedWeight > 0) {
      return {
        percent: Math.min(99, Math.max(1, Math.round((earnedWeight / denom) * 100))),
        mode: 'auto',
      }
    }
    return { percent: 0, mode: 'auto' }
  }

  // Server-aggregated V17 engineering weights from project metrics
  const completedWeight = options.completedWeight ?? 0
  const draftWeight = options.draftWeight ?? 0
  if (completedWeight > 0 || draftWeight > 0) {
    const weightedScore = completedWeight + draftWeight * 0.35
    return {
      percent: Math.min(99, Math.max(1, Math.round((weightedScore / V17_TOTAL_WEIGHT) * 100))),
      mode: 'auto',
    }
  }

  const completedCount = options.completedTemplatesCount ?? 0
  const draftCount = options.draftTemplatesCount ?? 0

  if (completedCount > 0) {
    return {
      percent: Math.min(99, Math.round((completedCount / TOTAL_ENGINEERING_FORMS) * 100)),
      mode: 'auto',
    }
  }
  if (draftCount > 0) {
    return {
      percent: Math.min(15, Math.round((draftCount / TOTAL_ENGINEERING_FORMS) * 50)),
      mode: 'auto',
    }
  }
  return { percent: 0, mode: 'auto' }
}

function clampStageIndex(raw: number): ConstructionStageIndex {
  if (raw >= 6) return 6
  if (raw <= 1) return 1
  return Math.round(raw) as ConstructionStageIndex
}

export function deriveProjectPortalSummary(
  project: Project,
  manualPercentOverride?: number | null,
): ProjectPortalSummary {
  const m = project.metrics
  const photosCount = m?.photosCount ?? 0
  const openObservationsCount = m?.openObservationsCount ?? 0
  const overdueObservationsCount = m?.overdueObservationsCount ?? 0
  const completedFormsCount = m?.completedFormsCount ?? 0
  const completedTemplatesCount = m?.completedTemplatesCount ?? 0
  const draftTemplatesCount = m?.draftTemplatesCount ?? 0

  let displayStatus: PortalProjectStatus
  if (project.status === 'completed' || project.status === 'archived') {
    displayStatus = 'completed'
  } else if (project.status === 'planned') {
    displayStatus = 'planned'
  } else if (overdueObservationsCount > 0) {
    displayStatus = 'delayed'
  } else {
    displayStatus = 'active'
  }

  const { percent: completionPercent, mode: completionMode } = calculateHybridCompletion({
    status: project.status,
    manualPercent: manualPercentOverride,
    completedTemplatesCount,
    draftTemplatesCount,
    completedWeight: m?.completedWeight,
    draftWeight: m?.draftWeight,
  })

  let stageBars: ConstructionStageIndex
  if (displayStatus === 'completed') {
    stageBars = 6
  } else if (typeof m?.highestStageIndex === 'number' && m.highestStageIndex >= 1) {
    stageBars = clampStageIndex(m.highestStageIndex)
  } else if (completionPercent >= 90) {
    stageBars = 5
  } else if (completionPercent >= 65) {
    stageBars = 4
  } else if (completionPercent >= 40) {
    stageBars = 3
  } else if (completionPercent >= 18) {
    stageBars = 2
  } else {
    stageBars = 1
  }

  const stageDef = getStageDefinition(stageBars)
  const stageLabel = m?.latestStageName?.trim() || stageDef.label

  return {
    displayStatus,
    statusLabel: PORTAL_STATUS_LABELS[displayStatus],
    completionPercent,
    completionMode,
    stageBars,
    stageLabel,
    stageShortLabel: stageDef.shortLabel,
    photosCount,
    openObservationsCount,
    overdueObservationsCount,
    completedFormsCount,
  }
}

export function computePortalKpis(
  projects: readonly Project[],
  manualOverrides?: ReadonlyMap<string, number>,
): PortalKpis {
  const counts: Record<PortalProjectStatus, number> = {
    active: 0,
    delayed: 0,
    completed: 0,
    planned: 0,
  }

  let inProgressCount = 0
  let inProgressCompletionSum = 0
  let overdueNotesCount = 0

  for (const project of projects) {
    const manual = manualOverrides?.get(project.id) ?? null
    const summary = deriveProjectPortalSummary(project, manual)
    counts[summary.displayStatus] += 1
    overdueNotesCount += summary.overdueObservationsCount

    if (summary.displayStatus === 'active' || summary.displayStatus === 'delayed') {
      inProgressCount += 1
      inProgressCompletionSum += summary.completionPercent
    }
  }

  const avgCompletionPercent = inProgressCount > 0
    ? Math.round(inProgressCompletionSum / inProgressCount)
    : (counts.completed > 0 && projects.length > 0 ? 100 : 0)

  return {
    total: projects.length,
    inProgressCount,
    avgCompletionPercent,
    overdueNotesCount,
    counts,
    hasPlanned: counts.planned > 0,
  }
}

export function filterPortalProjects(
  projects: readonly Project[],
  statusFilter: PortalStatusFilter,
  query: string,
): Project[] {
  const normalized = query.trim().toLowerCase()
  return projects.filter((project) => {
    if (statusFilter !== 'all') {
      const { displayStatus } = deriveProjectPortalSummary(project)
      if (displayStatus !== statusFilter) return false
    }
    if (!normalized) return true
    const haystack = [
      project.mosqueName,
      project.name,
      project.area,
      ...project.supervisors.map((s) => s.name),
    ]
      .join(' ')
      .toLowerCase()
    return haystack.includes(normalized)
  })
}
