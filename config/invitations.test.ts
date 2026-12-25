import { describe, expect, it } from 'vitest'
import config from '../protobase.config'

const organizations = config.auth ? config.auth.organizations : undefined
const roles = config.auth ? config.auth.roles : undefined

describe('organization invitations', () => {
  it('are offered in the sidebar to owners and admins', () => {
    expect(organizations).toMatchObject({ sidebarInvite: true })
  })

  it('make whoever accepts a participant, who reads and writes the channels', () => {
    expect(organizations).toMatchObject({ invitationAppRoles: ['participant'] })
  })

  it('can give participant as a moderator, so an admin who is only a moderator invites people who read and write', () => {
    expect(roles).toMatchObject({ moderator: { grants: ['participant'] } })
  })
})
