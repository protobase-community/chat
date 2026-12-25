import { addMember, removeMember, setMemberRoles, type AdminAuth, type ListedOrganization } from '@protobase/server'
import { owner, people, demoOrganization } from './demo-data'

type Member = ListedOrganization['members'][number]

/** How the seed adds a demo person other than the owner: a member, and a participant of the chat. */
export const participant = { role: 'member', appRoles: ['participant'] }

/** The seed's owner, as creating an organization makes its creator: its owner, a participant and moderator. */
export const ownerRoles = { role: 'owner', appRoles: ['participant', 'moderator'] }

const sameRoles = (member: Member, roles: { role: string; appRoles: string[] }) =>
  member.role === roles.role && [...member.appRoles].sort().join() === [...roles.appRoles].sort().join()

/**
 * What a reset changes of the demo organization's members to make them the seed's again. `owner`: whether the seed's owner
 * is to be added back (`add`), given the owner's roles again (`restore`) or has them (`keep`). `restore`: the seed's other people whose
 * roles a visitor changed, back to participants. `remove`: everyone the seed does not add, such as someone a visitor
 * invited and the developer's own account.
 */
export const memberChanges = (members: readonly Member[]) => {
  const ownerEmail: string = people[owner].email
  const seeded = new Set<string>(Object.values(people).map((person) => person.email))
  const found = members.find((member) => member.email === ownerEmail)
  const ownerChange = !found ? 'add' : sameRoles(found, ownerRoles) ? 'keep' : 'restore'
  const restore = members.filter((member) => member.email !== ownerEmail && seeded.has(member.email) && !sameRoles(member, participant))
  const remove = members.filter((member) => !seeded.has(member.email))
  return { owner: ownerChange, restore: restore.map((member) => member.email), remove: remove.map((member) => member.email) }
}

/**
 * Makes the demo organization's members the seed's. The seed's owner is an owner first, added back if a visitor removed
 * them, so the organization keeps an owner while anyone else is demoted or removed. Then the seed's other people get their
 * roles back and everyone else goes. Another demo person who is missing is the seed's to add.
 */
export const resetDemoMembers = async (auth: AdminAuth, members: readonly Member[]) => {
  const { owner: ownerChange, restore, remove } = memberChanges(members)
  const ownerMember = { organization: demoOrganization.slug, email: people[owner].email, ...ownerRoles }
  if (ownerChange === 'add') await addMember(auth, ownerMember)
  if (ownerChange === 'restore') await setMemberRoles(auth, ownerMember)
  for (const email of restore) await setMemberRoles(auth, { organization: demoOrganization.slug, email, ...participant })
  for (const email of remove) await removeMember(auth, { organization: demoOrganization.slug, email })
}
