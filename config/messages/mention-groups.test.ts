import { describe, expect, it } from 'vitest'
import { groupKeys } from './mention-groups'

describe('groupKeys', () => {
  it('passes no groups and distinct known ones', () => {
    expect(groupKeys([])).toBe(true)
    expect(groupKeys(['channel', 'here'])).toBe(true)
  })

  it('refuses an unknown key, a repeat or anything but an array', () => {
    expect(groupKeys(['everyone'])).toBe(false)
    expect(groupKeys(['here', 'here'])).toBe(false)
    expect(groupKeys('here')).toBe(false)
    expect(groupKeys(null)).toBe(false)
  })
})
