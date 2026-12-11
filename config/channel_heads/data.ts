import { f, resource } from '@protobase/schema'
import { roles } from '../roles'

/**
 * public.channel_heads: one row per channel with the key of its newest message, which the database moves as messages
 * come (db/migrations/043_channel_heads.sql). The sidebar follows the heads of the channels the reader reads as one
 * live query, which hears at most once a second, and marks a channel unread while its newest message is past the
 * reader's last read one, so a message writes one row however many people are in its channel. Whoever reads a channel
 * reads its head.
 */
export const channelHeads = resource('channel_heads')
  .table('channel_heads')
  .fields({
    channel_id: f.relation('channels').readOnly().filterable(),
    organization_id: f.text().readOnly(),
    last_message_id: f.integer().optional().readOnly(),
  })
  .primaryKey((r) => r.channel_id)
  .tenant((r) => r.organization_id)
  .parent((r) => r.channel_id, 'read')
  .access({
    read: roles.can('channel_heads.read'),
    create: () => false,
    update: () => false,
    delete: () => false,
  })
  // Each message moves its channel's head: no trigger copies that write for live updates, which the live queries read
  // from the WAL.
  .live({ triggers: false })
