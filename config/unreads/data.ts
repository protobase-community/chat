import { f, resource, where, type AccessContext } from '@protobase/schema'
import { roles } from '../roles'

/** The row filter of the signed-in person's own rows. */
const mine = (ctx: AccessContext) => where.eq('user_id', ctx.user!.id!)

/**
 * public.unreads: one row per person and conversation they are in, a channel or a direct message, exactly one of them:
 * whether it has a message they have not read, and how many of those mention them, a message in a direct message
 * counting as one that mentions everyone else in it. The database keeps them (db/migrations/042_unreads.sql): a new
 * message marks the row unread only when it was read, so a busy conversation writes it once, and counts each mention;
 * opening the conversation, which moves the person's read position, reads it again. `message_id` is the message that
 * changed it last. Each person reads only their own, the sidebar as one live query of all of them.
 */
export const unreads = resource('unreads')
  .table('unreads')
  .fields({
    id: f.integer().readOnly().filterable().sortable().dbDefault(),
    organization_id: f.text().readOnly(),
    user_id: f.text().readOnly().filterable(),
    channel_id: f.relation('channels').optional().readOnly().filterable(),
    direct_message_id: f.relation('direct_messages').optional().readOnly().filterable(),
    unread: f.boolean().readOnly(),
    mention_count: f.integer().readOnly(),
    message_id: f.integer().optional().readOnly(),
  })
  .primaryKey((r) => r.id)
  .tenant((r) => r.organization_id)
  .parent((r) => r.channel_id, 'read')
  .parent((r) => r.direct_message_id, 'read')
  .access({
    read: roles.can('unreads.read').and(mine),
    create: () => false,
    update: () => false,
    delete: () => false,
  })
  // The first message after a read can mark every member's row of a channel unread at once: no trigger copies those
  // writes for live updates, which the live queries read from the WAL.
  .live({ triggers: false })
