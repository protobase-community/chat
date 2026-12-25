import { addMember, isMemberByEmail, listUsers, organizationByKey, type AdminAuth } from '@protobase/server'
import { demoOrganization } from './demo-data'

/**
 * The developer's own account, the store's first, joins the demo organization as its admin and moderator, so it sees the
 * members' names, can invite, and deletes anyone's messages. Only the local seed does this: the hosted demo's reset
 * keeps the organization to its demo people.
 */
export const joinDeveloper = async (auth: AdminAuth) => {
  // Users list oldest first, so the first page's first is the store's first account.
  const [developer] = (await listUsers(auth)).users
  const organization = await organizationByKey(auth, demoOrganization.slug)
  if (!developer || !organization) throw new Error('Seed the demo organization before the developer joins it')
  if (await isMemberByEmail(auth, organization.id, developer.email)) return
  await addMember(auth, { organization: demoOrganization.slug, email: developer.email, role: 'admin', appRoles: ['moderator'] })
}
