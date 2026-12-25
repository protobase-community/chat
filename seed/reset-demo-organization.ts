import type postgres from 'postgres'
import type { AdminAuth } from '@protobase/server'
import { allOrganizations } from './all-pages'
import { demoOrganization } from './demo-data'
import { resetDemoMembers } from './demo-members'
import { seedDemoOrganization } from './demo-organization'

/**
 * Returns the demo organization to the seed's state: every message, thread, reaction, file, read position, notification setting,
 * channel and direct message in it goes, visitors' and the seed's alike, and the seed writes its own again, as of `now`, in the
 * same transaction, so nobody sees the organization empty. Its name and members go back to the seed's defaults:
 * anyone else leaves it, the developer's own account too. Other organizations and every account stay as they are.
 * `deleteFiles` gets the stored files of the attachments it took, once that has committed:
 * SQL schedules no file's deletion, as the API does.
 * Answers the passwords of the demo people it created, as the seed does.
 */
export const resetDemoOrganization = async (auth: AdminAuth, sql: postgres.Sql, now: Date, deleteFiles: (files: string[]) => Promise<void>) => {
  const existing = (await allOrganizations(auth)).find((organization) => organization.slug === demoOrganization.slug)
  if (existing) {
    await resetDemoMembers(auth, existing.members)
    if (existing.name !== demoOrganization.name) {
      const { adapter } = await auth.$context
      await adapter.update({
        model: 'organization',
        where: [{ field: 'id', value: existing.id }],
        update: { name: demoOrganization.name },
      })
    }
  }
  let files: string[] = []
  const created = await seedDemoOrganization(auth, sql, now, async (tx, organizationId) => {
    await tx`delete from public.reactions where organization_id = ${organizationId}`
    await tx`delete from public.read_positions where organization_id = ${organizationId}`
    await tx`delete from public.notification_settings where organization_id = ${organizationId}`
    const taken = await tx<{ file: string }[]>`delete from public.attachments where organization_id = ${organizationId} returning file`
    files = taken.map((row) => row.file)
    // In one statement, so a thread's first message and its replies go together.
    await tx`delete from public.messages where organization_id = ${organizationId}`
    await tx`delete from public.channels where organization_id = ${organizationId}`
    await tx`delete from public.direct_messages where organization_id = ${organizationId}`
  })
  await deleteFiles(files)
  return created
}
