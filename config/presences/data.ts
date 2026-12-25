import { f, resource, where } from '@protobase/schema'
import { roles } from '../roles'

/**
 * public.presences: whether each person is online, away or offline, over all their devices, and since when, as the
 * realtime relay reports it (`realtime.relay.presence` in protobase.config.ts). Only the relay writes it. Someone reads
 * their own record alone: nothing here says who shares an organization, so the others' presence reaches a page as the relay
 * tells it of their changes.
 */
export const presences = resource('presences')
  .table('presences')
  .fields({
    // Filterable, as pages read the presence of the people they show by it: `in(user_id, ...)`.
    user_id: f.text().readOnly().filterable(),
    status: f.enum(['online', 'away', 'offline']).readOnly(),
    since: f.timestamp().readOnly(),
  })
  .primaryKey((r) => r.user_id)
  .access({
    read: roles.can('presences.read').and((ctx) => where.eq('user_id', ctx.user!.id!)),
    create: () => false,
    update: () => false,
    delete: () => false,
  })
  .live()
