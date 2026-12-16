import { view } from '@protobase/schema'
import type { notificationSettings } from './data'

/**
 * A person's notification settings are set from the bell in a conversation's header, which names the levels by these
 * labels, so they have no sidebar entry of their own. In a direct message every message is written to its members, so
 * "Mentions and direct messages" tells them of each one.
 */
export const notificationSettingsView = view<typeof notificationSettings>('notification_settings')
  .names({ singular: 'Notification setting', plural: 'Notification settings' })
  .nav({ hidden: true })
  .fields((r) => ({
    level: r.level.valueLabels({ all: 'All new messages', mentions: 'Mentions and direct messages', nothing: 'Nothing' }),
  }))
