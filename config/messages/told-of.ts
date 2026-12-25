import { defaultSetting, type NotificationSetting } from '../notification_settings/data'
import type { MentionGroup } from './mention-groups'

/** The conversation a message is in, as telling people of it needs it. `memberIds` is null for a public channel. */
export type Conversation =
  | { kind: 'channel'; id: number; name: string; memberIds: string[] | null }
  | { kind: 'direct_message'; id: number; memberIds: string[] }

/**
 * Why a person is told of a message, which its notification says: they are another member of its direct message, it
 * mentions them, `@channel` or, while they are online, `@here`, it is a reply in a channel's thread they wrote in, its
 * first message or an earlier reply, or they hear of every message of the channel.
 */
export type Reason = 'direct_message' | 'mention' | MentionGroup | 'thread' | 'message'

/** The people told of a message for one reason. */
export type Told = { reason: Reason; userIds: string[] }

/** A new message, as telling people of it needs it. `threadId` is a reply's thread's first message, null otherwise. */
export type NewMessage = { author_id: string; mentions: string[]; groups: MentionGroup[]; threadId: number | null }

/**
 * Who might hear of a message besides those it names: `people`, the conversation's, whom `@channel` reaches (in a public
 * channel the organization's, read only when the message mentions a group); `online`, those of them `@here` reaches;
 * `threadWriters`, the others who wrote in a reply's thread; and `settings`, each person's who changed theirs.
 */
export type Audience = { people: string[]; online: string[]; threadWriters: string[]; settings: Map<string, NotificationSetting> }

/** Whether a person with `setting` hears of a message for `reason`: every message at `all`, all but the plain ones at `mentions`. */
export const hears = (setting: NotificationSetting, reason: Reason) => {
  if (setting.muted || setting.level === 'nothing') return false
  return setting.level === 'all' || reason !== 'message'
}

/** The people at level `all`, who hear of every message of the conversation's flow. */
const hearingAll = (settings: Map<string, NotificationSetting>) => [...settings].filter(([, setting]) => setting.level === 'all').map(([id]) => id)

/** The candidates for each reason, in the order a person who fits several is told for the first. */
const reasonsOf = (message: NewMessage, conversation: Conversation, audience: Audience): Told[] => {
  if (conversation.kind === 'direct_message') return [{ reason: 'direct_message', userIds: conversation.memberIds }]
  const online = new Set(audience.online)
  return [
    { reason: 'mention', userIds: message.mentions },
    { reason: 'channel', userIds: message.groups.includes('channel') ? audience.people : [] },
    { reason: 'here', userIds: message.groups.includes('here') ? audience.people.filter((id) => online.has(id)) : [] },
    { reason: 'thread', userIds: audience.threadWriters },
    { reason: 'message', userIds: message.threadId == null ? hearingAll(audience.settings) : [] },
  ]
}

/**
 * Who a message tells, before who may read it is checked, each person once and for the first reason that fits: in a
 * direct message its other members; in a channel the people it mentions, then those `@channel` and `@here` reach, then,
 * of a reply, the others who wrote in its thread, then, of a message of the flow, those who hear of every message. Each
 * only as their notification setting of the conversation lets them hear: nobody who muted it or set it to nothing. Of a
 * private channel only its members, and never its author. Reasons nobody is told for are left out.
 */
export const toldOf = (message: NewMessage, conversation: Conversation, audience: Audience): Told[] => {
  const members = conversation.memberIds
  const told = new Set([message.author_id])
  const take = ({ reason, userIds }: Told): Told => {
    const taken = [...new Set(userIds)].filter((id) => !told.has(id) && (members == null || members.includes(id)) && hears(audience.settings.get(id) ?? defaultSetting, reason))
    for (const id of taken) told.add(id)
    return { reason, userIds: taken }
  }
  return reasonsOf(message, conversation, audience)
    .map(take)
    .filter((group) => group.userIds.length > 0)
}
