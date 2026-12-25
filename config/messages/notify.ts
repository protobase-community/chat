import { unscoped, type Db } from '@protobase/query'
import { parseRoles, sendNotification, subscription } from '@protobase/server'
import type { NotificationSetting } from '../notification_settings/data'
import { roles } from '../roles'
import { mentionGroups, type MentionGroup } from './mention-groups'
import { notificationOf } from './notification'
import { toldOf, type Conversation } from './told-of'

/** The app's public address, which notifications link to; never one a request names. */
const appOrigin = () => {
  const url = process.env.PROTOBASE_URL
  if (!url) throw new Error('PROTOBASE_URL is not set: notifications link to the app at its address')
  return url
}

const ids = (value: unknown) => (Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [])

const groupsOf = (value: unknown) => mentionGroups.map((group) => group.key).filter((key): key is MentionGroup => ids(value).includes(key))

/** The channel or direct message a message is in. */
const conversationOf = async (db: Db, message: Record<string, unknown>): Promise<Conversation> => {
  if (message.channel_id != null) {
    const channel = await db.selectFrom('public.channels').select(['id', 'name', 'member_ids']).where('id', '=', Number(message.channel_id)).executeTakeFirstOrThrow()
    return { kind: 'channel', id: channel.id, name: channel.name, memberIds: channel.member_ids == null ? null : ids(channel.member_ids) }
  }
  const direct = await db.selectFrom('public.direct_messages').select(['id', 'member_ids']).where('id', '=', Number(message.direct_message_id)).executeTakeFirstOrThrow()
  return { kind: 'direct_message', id: direct.id, memberIds: ids(direct.member_ids) }
}

/**
 * Those of `people`, or with `everyone` all, who may read the organization's messages: its members, not banned, whose
 * roles there, global and the membership's, grant `messages.read`. A superuser who is no member is left out, as the
 * composer never offers them.
 */
const readersAmong = async (db: Db, organizationId: string, people: string[] | 'everyone') => {
  if (people !== 'everyone' && people.length === 0) return []
  // The subscription works in no organization, so it reads every organization's members and keeps to this one itself.
  const rows = await db
    .selectFrom(unscoped('a new message tells members of its own organization only, which the query names', 'auth.member').as('member'))
    .innerJoin('auth.user as user', 'user.id', 'member.user_id')
    .select(['user.id', 'user.role', 'member.app_roles'])
    .where('member.organization_id', '=', organizationId)
    .$if(people !== 'everyone', (query) => query.where('user.id', 'in', people as string[]))
    .where((eb) => eb.or([eb('user.banned', 'is not', true), eb('user.ban_expires', '<', new Date())]))
    .execute()
  return rows.filter((row) => roles.has({ id: row.id, roles: [...parseRoles(row.role), ...ids(row.app_roles)] }, 'messages.read')).map((row) => String(row.id))
}

/** The notification settings people changed of the conversation, by person: one query, by the conversation's index. */
const settingsOf = async (db: Db, conversation: Conversation) => {
  const rows = await db
    .selectFrom('public.notification_settings')
    .select(['user_id', 'level', 'muted'])
    .where(conversation.kind === 'channel' ? 'channel_id' : 'direct_message_id', '=', conversation.id)
    .execute()
  return new Map(rows.map((row): [string, NotificationSetting] => [String(row.user_id), { level: row.level, muted: row.muted }]))
}

/** Those of `people` online now, as the realtime relay reports them. */
const onlineAmong = async (db: Db, people: string[]) => {
  if (people.length === 0) return []
  const rows = await db.selectFrom('public.presences').select('user_id').where('user_id', 'in', people).where('status', '=', 'online').execute()
  return rows.map((row) => String(row.user_id))
}

/**
 * The people who wrote in the thread of the message `threadId` before the reply `replyId`, its first message or an
 * earlier reply, each once, as the reply came: its job may run after later replies. One query, by the primary key and
 * the thread's index.
 */
const threadWritersOf = async (db: Db, threadId: number, replyId: number) => {
  const rows = await db
    .selectFrom('public.messages')
    .select('author_id')
    .distinct()
    .where((eb) => eb.or([eb('id', '=', threadId), eb('thread_id', '=', threadId)]))
    .where('id', '<', replyId)
    .execute()
  return rows.map((row) => String(row.author_id))
}

/**
 * Tells people of a new message, in their bell and as push, as their notification settings of its conversation let them
 * hear: in a direct message its other members; in a channel those it mentions, everyone in it for `@channel` and those
 * online for `@here`, of a reply the others who wrote in its thread, and those who hear of every message. Never its
 * author, each person once, and only those who may read it, since the notification shows its start. A public channel's
 * people, the organization's readers, are read only when the message mentions a group.
 */
export const notifyOfMessages = subscription('notifyOfMessages', {
  events: ['messages.created'],
  run: async ({ data }, { db }) => {
    const message = data.after!
    const organizationId = String(message.organization_id)
    const conversation = await conversationOf(db, message)
    const threadId = message.thread_id == null ? null : Number(message.thread_id)
    const groups = groupsOf(message.mentioned_groups)
    const organizationReaders = conversation.memberIds == null && groups.length > 0 ? await readersAmong(db, organizationId, 'everyone') : null
    const people = organizationReaders ?? conversation.memberIds ?? []
    const audience = {
      people,
      online: groups.includes('here') ? await onlineAmong(db, people) : [],
      threadWriters: threadId != null && conversation.kind === 'channel' ? await threadWritersOf(db, threadId, Number(message.id)) : [],
      settings: await settingsOf(db, conversation),
    }
    const reasons = toldOf({ author_id: String(message.author_id), mentions: ids(message.mentions), groups, threadId }, conversation, audience)
    const candidates = reasons.flatMap((group) => group.userIds)
    const readers = new Set(organizationReaders ?? (await readersAmong(db, organizationId, candidates)))
    const told = reasons.map((group) => ({ ...group, userIds: group.userIds.filter((id) => readers.has(id)) })).filter((group) => group.userIds.length > 0)
    if (told.length === 0) return
    const author = await db.selectFrom('auth.user').select('name').where('id', '=', String(message.author_id)).executeTakeFirstOrThrow()
    const toldMessage = { sender: author.name, body: message.body == null ? null : String(message.body), threadId }
    for (const group of told) {
      await sendNotification(db, { userIds: group.userIds, inbox: true }, notificationOf(toldMessage, conversation, group.reason, appOrigin()))
    }
  },
})
