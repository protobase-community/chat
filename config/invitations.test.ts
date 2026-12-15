import { describe, expect, it } from 'vitest'
import config from '../protobase.config'

const organizations = config.auth ? config.auth.organizations : undefined

describe('workspace invitations', () => {
  it('are offered in the sidebar to owners and admins', () => {
    expect(organizations).toMatchObject({ sidebarInvite: true })
  })

  it('make whoever accepts a participant, who reads and writes the channels', () => {
    expect(organizations).toMatchObject({ invitationAppRoles: ['participant'] })
  })
})
