import { describe, expect, it } from 'vitest'
import { demoProjects, demoSupervisor } from '../data/demoProjects'
import { demoProjectRepository } from '../data/demoProjectRepository'
import { selectProjects } from './selectProjects'
import type { Project } from './project'

describe('project views and identity', () => {
  it('keeps one record per project, with valid independent/shared supervision', () => {
    expect(demoProjects).toHaveLength(6)
    expect(new Set(demoProjects.map((project) => project.id)).size).toBe(6)
    for (const project of demoProjects) {
      expect(new Set(project.supervisors.map((person) => person.id)).size).toBe(project.supervisors.length)
      if (project.type === 'independent') expect(project.supervisors).toHaveLength(1)
      else expect(project.supervisors.length).toBeGreaterThan(1)
    }
  })

  it('shows independent and shared projects in the current supervisor’s view', () => {
    const mine = selectProjects(demoProjects, 'mine', demoSupervisor.id)
    expect(mine.map((project) => project.id)).toEqual([
      'demo-project-01', 'demo-project-02', 'demo-project-03', 'demo-project-04',
    ])
  })

  it('shares the same project ID across supervisors and counts it once in all', () => {
    const shared = demoProjects.find((project) => project.id === 'demo-project-02')!
    for (const person of shared.supervisors) {
      expect(selectProjects(demoProjects, 'shared', person.id)).toContain(shared)
    }
    const all = selectProjects(demoProjects, 'all', demoSupervisor.id)
    expect(all.filter((project) => project.id === shared.id)).toHaveLength(1)
    expect(all).toHaveLength(6)
  })

  it('excludes other supervisors’ shared projects from my shared view', () => {
    expect(selectProjects(demoProjects, 'shared', demoSupervisor.id).map((project) => project.id))
      .toEqual(['demo-project-02', 'demo-project-04'])
    expect(selectProjects(demoProjects, 'mine', 'unknown')).toEqual([])
  })

  it('keeps distinct projects in the same mosque separate', () => {
    const results = selectProjects(demoProjects, 'all', demoSupervisor.id, 'النور')
    expect(results.map((project) => project.id)).toEqual(['demo-project-01', 'demo-project-04'])
  })

  it.each([
    ['الوُضُوء', ['demo-project-01']],
    ['  إلانارة ', ['demo-project-04']],
    ['الرحمه', ['demo-project-03']],
    ['الاناره الداخليه', ['demo-project-04']],
    ['الهدي', ['demo-project-05']],
    ['الداخلىة', ['demo-project-04']],
    ['المنطقة ب', ['demo-project-02']],
    ['المشرف الثالث', ['demo-project-04', 'demo-project-06']],
    ['لا يوجد', []],
  ])('searches Arabic text with normalization: %s', (query, expected) => {
    expect(selectProjects(demoProjects, 'all', demoSupervisor.id, query).map((project) => project.id)).toEqual(expected)
  })

  it('does not mutate the source when filtering and searching', () => {
    const before = JSON.stringify(demoProjects)
    selectProjects(Object.freeze([...demoProjects]), 'shared', demoSupervisor.id, 'السلام')
    expect(JSON.stringify(demoProjects)).toBe(before)
  })

  it('supports an empty repository and missing IDs without inventing data', () => {
    expect(selectProjects([] as Project[], 'all', demoSupervisor.id)).toEqual([])
    expect(demoProjectRepository.findById('unknown')).toBeUndefined()
    expect(demoProjectRepository.findById('demo-project-02')?.supervisors).toHaveLength(2)
  })
})
