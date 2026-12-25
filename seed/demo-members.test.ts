import { describe, expect, it } from 'vitest'
import { memberChanges } from './demo-members'

const maya = { email: 'maya@example.com', role: 'owner' as const, appRoles: ['participant', 'moderator'] }
const sam = { email: 'sam@example.com', role: 'member' as const, appRoles: ['participant'] }
const lena = { email: 'lena@example.com', role: 'member' as const, appRoles: ['participant'] }

describe('the demo members a reset changes', () => {
  it('changes nothing of the seed’s own members', () => {
    expect(memberChanges([maya, sam, lena])).toEqual({ owner: 'keep', restore: [], remove: [] })
  })

  it('removes everyone the seed does not add, the developer’s account too', () => {
    const developer = { email: 'ops@example.com', role: 'admin' as const, appRoles: ['moderator'] }
    const invited = { email: 'guest@example.com', role: 'member' as const, appRoles: ['participant'] }
    expect(memberChanges([maya, sam, lena, developer, invited])).toEqual({ owner: 'keep', restore: [], remove: ['ops@example.com', 'guest@example.com'] })
  })

  it('restores the roles a visitor changed: the owner’s and a participant’s', () => {
    const demoted = { ...maya, role: 'admin' as const }
    const promoted = { ...sam, role: 'admin' as const, appRoles: ['participant', 'moderator'] }
    expect(memberChanges([demoted, promoted, lena])).toEqual({ owner: 'restore', restore: ['sam@example.com'], remove: [] })
  })

  it('adds the seed’s owner back when a visitor removed them, so the organization keeps an owner', () => {
    const soleOwner = { ...sam, role: 'owner' as const }
    expect(memberChanges([soleOwner, lena])).toEqual({ owner: 'add', restore: ['sam@example.com'], remove: [] })
  })
})
