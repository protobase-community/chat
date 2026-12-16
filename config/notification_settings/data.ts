import { f, resource, where, type AccessContext } from '@protobase/schema'
import { roles } from '../roles'

/** How much of a conversation tells a reader, in the order the bell offers them. */
export const notificationLevels = ['all', 'mentions', 'nothing'] as const

export type NotificationLevel = (typeof notificationLevels)[number]

/** A person's notification setting of one conversation. */
export type NotificationSetting = { level: NotificationLevel; muted: boolean }

/** The setting of a person who never changed theirs: mentions, and in a direct message every message, unmuted. */
export const defaultSetting: NotificationSetting = { level: 'mentions', muted: false }

/** The row filter of the signed-in person's own settings. */
const mine = (ctx: AccessContext) => where.eq('user_id', ctx.user!.id!)

/**
 * public.notification_settings: how a channel or a direct message, exactly one of them, notifies one person, set from
 * the bell in its header: its level and whether they muted it. A person without a setting gets the level's default, as
 * the bell shows it. Each person, the superuser too, reads and changes only their own, and only of a conversation they
 * read; config/messages/notify.ts reads them all to decide who is told of a message. Unique: (user_id, channel_id) and
 * (user_id, direct_message_id).
 */
export const notificationSettings = resource('notification_settings')
  .table('notification_settings')
  .fields({
    id: f.integer().readOnly().filterable().sortable().dbDefault(),
    organization_id: f.text().readOnly(),
    user_id: f.text().readOnly().filterable(),
    channel_id: f.relation('channels').optional().filterable().access({ update: () => false }),
    direct_message_id: f.relation('direct_messages').optional().filterable().access({ update: () => false }),
    level: f.enum(notificationLevels).default(defaultSetting.level),
    muted: f.boolean().default(defaultSetting.muted),
  })
  .primaryKey((r) => r.id)
  .tenant((r) => r.organization_id)
  .author((r) => r.user_id)
  .parent((r) => r.channel_id, 'read')
  .parent((r) => r.direct_message_id, 'read')
  .validate((setting) => ((setting.channel_id == null) === (setting.direct_message_id == null) ? [{ field: 'channel_id', message: 'A notification setting is of a channel or a direct message, one of them' }] : undefined))
  .access({
    read: roles.can('notification_settings.read').and(mine),
    update: roles.can('notification_settings.update').and(mine),
    delete: () => false,
  })
