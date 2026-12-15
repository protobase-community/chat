import { removeMember, setMemberRoles, type AdminAuth, type ListedOrganization } from '@protobase/server'
import { owner, people, workspace } from './demo-data'

type Member = ListedOrganization['members'][number]

/** How the seed adds a demo person other than the owner: a member, and a participant of the chat. */
export const participant = { role: 'member', appRoles: ['participant'] }

const sameRoles = (member: Member) =>
  member.role === participant.role && [...member.appRoles].sort().join() === [...participant.appRoles].sort().join()

/**
 * What a reset changes of the demo workspace's members to make them the seed's again. `restore`: the seed's people whose
 * roles a visitor changed, the owner back to owner and the others to participants. `remove`: everyone the seed does not
 * add, such as someone a visitor invited and the developer's own account.
 */
export const memberChanges = (members: readonly Member[]) => {
  const ownerEmail: string = people[owner].email
  const seeded = new Set<string>(Object.values(people).map((person) => person.email))
  const restore = members.filter((member) => {
    if (!seeded.has(member.email)) return false
    if (member.email === ownerEmail) return member.role !== 'owner'
    return !sameRoles(member)
  })
  const remove = members.filter((member) => !seeded.has(member.email))
  return { restore: restore.map((member) => member.email), remove: remove.map((member) => member.email) }
}

/**
 * Makes the demo workspace's members the seed's: restores the seed's people's roles first, so its owner is one again
 * before anyone else goes, then removes everyone else. A demo person who is missing is the seed's to add.
 */
export const resetDemoMembers = async (auth: AdminAuth, members: readonly Member[]) => {
  const { restore, remove } = memberChanges(members)
  const ownerEmail = people[owner].email
  for (const email of restore) {
    const roles = email === ownerEmail ? { role: 'owner' } : participant
    await setMemberRoles(auth, { organization: workspace.slug, email, ...roles })
  }
  for (const email of remove) await removeMember(auth, { organization: workspace.slug, email })
}
