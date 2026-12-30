import { beforeEach, describe, expect, it } from 'vitest'
import type { Person } from '../../../shared/projects'
import {
  getVisibleModules,
  isExternalAccountUser,
  resolveDefaultLandingPath,
} from './moduleAccess'
import {
  loadStoredCustomLabels,
  resetCustomLabelsCacheForTests,
  saveStoredCustomLabels,
  setActiveCustomLabelsUserId,
} from './customLabels'

describe('moduleAccess helpers', () => {
  it('hides hidden modules and redirects single-module users straight to their only module', () => {
    const invOnly: Person = {
      id: 'u-inv',
      name: 'أمين المستودع',
      accountType: 'internal',
      moduleAccess: { projects: 'hidden', inventory: 'supervisor', management: 'hidden' },
      defaultLandingModule: 'portal',
    }
    expect(getVisibleModules(invOnly)).toEqual(['inventory'])
    expect(resolveDefaultLandingPath(invOnly)).toBe('/inv')
  })

  it('respects defaultLandingModule when multiple modules are visible', () => {
    const multi: Person = {
      id: 'u-multi',
      name: 'مدير عام',
      accountType: 'internal',
      moduleAccess: { projects: 'dept_manager', inventory: 'viewer', management: 'supervisor' },
      defaultLandingModule: 'management',
    }
    expect(getVisibleModules(multi)).toEqual(['projects', 'inventory', 'management'])
    expect(resolveDefaultLandingPath(multi)).toBe('/mgmt')
  })

  it('isolates contractor and consultant accounts from all internal modules', () => {
    const contractor: Person = {
      id: 'u-ext',
      name: 'مقاول',
      accountType: 'contractor',
      moduleAccess: { projects: 'dept_manager', inventory: 'dept_manager', management: 'dept_manager' },
      defaultLandingModule: 'projects',
    }
    expect(isExternalAccountUser(contractor)).toBe(true)
    expect(getVisibleModules(contractor)).toEqual([])
    expect(resolveDefaultLandingPath(contractor)).toBe('/portal')
  })
})

describe('customLabels per-user localStorage isolation', () => {
  beforeEach(() => {
    localStorage.clear()
    resetCustomLabelsCacheForTests()
  })

  it('isolates stored dailySections per userId when switching accounts on the same browser', () => {
    setActiveCustomLabelsUserId('user-a')
    saveStoredCustomLabels({ dailySections: [{ id: 'a1', label: 'وسم أ' }] })
    expect(loadStoredCustomLabels().dailySections).toEqual([{ id: 'a1', label: 'وسم أ' }])

    setActiveCustomLabelsUserId('user-b')
    expect(loadStoredCustomLabels().dailySections).toBeUndefined()
    saveStoredCustomLabels({ dailySections: [{ id: 'b1', label: 'وسم ب' }] })
    expect(loadStoredCustomLabels().dailySections).toEqual([{ id: 'b1', label: 'وسم ب' }])

    setActiveCustomLabelsUserId('user-a')
    expect(loadStoredCustomLabels().dailySections).toEqual([{ id: 'a1', label: 'وسم أ' }])
  })
})
