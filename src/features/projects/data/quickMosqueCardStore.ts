export interface QuickMosqueNote {
  id: string
  text: string
  done: boolean
  createdAt: string
}

export interface QuickMosqueCardData {
  caretakerName: string
  caretakerPhone: string
  electricityMeterNumber: string
  electricalPanelLocation: string
  acType: string
  notes: QuickMosqueNote[]
}

const STORAGE_PREFIX = 'masajid:quick-mosque-card:v1:'

export function emptyQuickMosqueCardData(): QuickMosqueCardData {
  return {
    caretakerName: '',
    caretakerPhone: '',
    electricityMeterNumber: '',
    electricalPanelLocation: '',
    acType: '',
    notes: [],
  }
}

export function loadQuickMosqueCardData(projectId: string): QuickMosqueCardData {
  if (typeof window === 'undefined') return emptyQuickMosqueCardData()
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${projectId}`)
    if (!raw) return emptyQuickMosqueCardData()
    const parsed = JSON.parse(raw) as Partial<QuickMosqueCardData>
    const notes: QuickMosqueNote[] = Array.isArray(parsed.notes)
      ? parsed.notes
          .filter((item): item is QuickMosqueNote =>
            Boolean(item && typeof item === 'object' && typeof item.id === 'string' && typeof item.text === 'string'),
          )
          .map((item) => ({
            id: item.id,
            text: item.text,
            done: Boolean(item.done),
            createdAt: typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
          }))
      : []
    return {
      caretakerName: typeof parsed.caretakerName === 'string' ? parsed.caretakerName : '',
      caretakerPhone: typeof parsed.caretakerPhone === 'string' ? parsed.caretakerPhone : '',
      electricityMeterNumber: typeof parsed.electricityMeterNumber === 'string' ? parsed.electricityMeterNumber : '',
      electricalPanelLocation: typeof parsed.electricalPanelLocation === 'string' ? parsed.electricalPanelLocation : '',
      acType: typeof parsed.acType === 'string' ? parsed.acType : '',
      notes,
    }
  } catch {
    return emptyQuickMosqueCardData()
  }
}

export function saveQuickMosqueCardData(projectId: string, data: QuickMosqueCardData): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${projectId}`, JSON.stringify(data))
  } catch {
    // Ignore storage quota or privacy restrictions gracefully
  }
}
