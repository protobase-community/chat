import { f, resource } from '@protobase/schema'
import { roles } from '../roles'

/** Resolve message author and mention IDs to names within the reader's organization. */
export const chatPeople = resource('chat_people')
  .table('chat_people')
  .fields({
    id: f.text().readOnly(),
    organization_id: f.text().readOnly(),
    user_id: f.text().readOnly().filterable(),
    name: f.text().readOnly(),
  })
  .primaryKey((r) => r.id)
  .tenant((r) => r.organization_id)
  .access({
    read: roles.can('chat_people.read'),
    create: () => false,
    update: () => false,
    delete: () => false,
  })
