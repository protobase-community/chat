import { f, resource, where, type AccessContext } from '@protobase/schema'
import { roles } from '../roles'

/** The row filter of the signed-in person's own rows. */
const mine = (ctx: AccessContext) => where.eq('user_id', ctx.user!.id!)

/**
 * public.unreads: one row per person and conversation they are in, a channel or a direct message, exactly one of them:
 * the newest message they read, and how many since mention them, a message in a direct message counting as one that
 * mentions everyone else in it. The database keeps them (db/migrations/043_channel_heads.sql): a message writes only
 * the rows of the people it mentions, and opening the conversation, which moves the person's read position, moves
 * `last_read_id` and clears the count. A channel is unread while its head is past `last_read_id`. `message_id` is the
 * mention that changed it last. Each person reads only their own, the sidebar as one live query of all of them.
 */
export const unreads = resource('unreads')
  .table('unreads')
  .fields({
    id: f.integer().readOnly().filterable().sortable().dbDefault(),
    organization_id: f.text().readOnly(),
    user_id: f.text().readOnly().filterable(),
    channel_id: f.relation('channels').optional().readOnly().filterable(),
    direct_message_id: f.relation('direct_messages').optional().readOnly().filterable(),
    last_read_id: f.integer().optional().readOnly(),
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
  // No trigger copies their writes for live updates, which the live queries read from the WAL.
  .live({ triggers: false })
