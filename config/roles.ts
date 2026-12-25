import { defineRoles } from '@protobase/schema'

/** What everyone in an organization does, a moderator too, since a session acts with one role at a time. */
const participating = ['channels.read', 'channels.create', 'chat_people.read', 'direct_messages.read', 'direct_messages.create', 'messages.read', 'messages.create', 'messages.update', 'reactions.read', 'reactions.create', 'reactions.delete', 'read_positions.read', 'read_positions.create', 'read_positions.update', 'notification_settings.read', 'notification_settings.create', 'notification_settings.update', 'attachments.read', 'attachments.create', 'presences.read'] as const

/**
 * An organization's participants read and start its channels and direct messages and post in them; the access rules of
 * config/channels/data.ts and config/direct_messages/data.ts keep private ones to their members, and those of
 * config/read_positions/data.ts and config/notification_settings/data.ts each read position and notification setting to
 * its person. Those of config/messages/data.ts and
 * config/reactions/data.ts let each person edit only their own messages and take back only their own reactions,
 * those of config/attachments/data.ts each person share files only in their own messages, and those of
 * config/presences/data.ts each person read only their own presence. A participant deletes
 * their own messages and files (`.own`, by `.owner()`), and a moderator, an organization's owners and the admins they
 * pick, any they read, never editing them.
 */
export const roles = defineRoles<'attachments' | 'channels' | 'chat_people' | 'direct_messages' | 'messages' | 'notification_settings' | 'presences' | 'reactions' | 'read_positions'>({
  admin: ['*'],
  participant: [...participating, 'messages.delete.own', 'attachments.delete.own'],
  moderator: [...participating, 'messages.delete', 'attachments.delete'],
})
