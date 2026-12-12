import { beforeEach, describe, expect, it } from 'vitest'
import { clearDraft, loadDraft, saveDraft } from './drafts'

describe('local draft persistence', () => {
  beforeEach(() => {
    window.localStorage.clear()
  })

  it('saves, restores, and clears typed form drafts', () => {
    const sample = { notes: 'متابعة أعمال السباكة', clientRequestId: 'abc' }
    saveDraft('visit:u1:p1:new', sample)
    expect(loadDraft<typeof sample>('visit:u1:p1:new')).toEqual(sample)
    clearDraft('visit:u1:p1:new')
    expect(loadDraft('visit:u1:p1:new')).toBeUndefined()
  })

  it('returns undefined when stored JSON is corrupted', () => {
    window.localStorage.setItem('masajid:draft:v1:broken', '{bad-json')
    expect(loadDraft('broken')).toBeUndefined()
  })
})
