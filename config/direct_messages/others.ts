import { sql } from 'kysely'
import type { ReaderCompute } from '@protobase/schema'
import { groupLabel, type Activity } from './person-status'

/** The people of a direct message other than the reader, by user id; none for a value that is no list of ids. */
const othersOf = (memberIds: unknown, reader: string) => (Array.isArray(memberIds) ? (memberIds as string[]).filter((id) => id !== reader) : [])

/**
 * The reader field `other_member`: the one other person of a one-to-one direct message, whose presence and status the
 * sidebar draws beside its title; empty for a group.
 */
export const otherMember: ReaderCompute<string> = (conversations, { caller }) =>
  conversations.map((conversation) => {
    const others = othersOf(conversation.member_ids, caller.id)
    return others.length === 1 ? others[0] : undefined
  })

type PresenceRow = { user_id: string; status: 'online' | 'away' | 'offline' }
type StatusRow = { user_id: string; availability: 'automatic' | 'busy' | 'do_not_disturb'; text: string | null; clears_at: Date | null }

/** Someone offline is told of as someone without the chat open, by saying nothing of their activity. */
const activityOf = (presence: PresenceRow['status'] | undefined): Activity | undefined => (presence === 'offline' ? undefined : presence)

/**
 * The reader field `others_label`: a group direct message's other people with their presence and status, such as
 * "Sam Okafor: Online; Lena Fischer: Away, On vacation", for the sidebar's tooltip and screen readers; empty for a
 * one-to-one one, whose person the sidebar draws, and for a group where nobody has either. It reads the names, the
 * presences the realtime relay keeps (config/presences/data.ts) and the statuses of Protobase's status table
 * (`status: {}` in protobase.config.ts) of the whole page's people at once.
 */
export const othersLabel: ReaderCompute<string> = async (conversations, { caller, db, memberNames }) => {
  const groups = conversations.map((conversation) => {
    const others = othersOf(conversation.member_ids, caller.id)
    return others.length > 1 ? others : []
  })
  const people = [...new Set(groups.flat())]
  if (people.length === 0) return groups.map(() => undefined)

  const [names, presences, statuses] = await Promise.all([
    memberNames(people),
    sql<PresenceRow>`select user_id, status from presences where user_id in (${sql.join(people)})`.execute(db),
    sql<StatusRow>`select user_id, availability, text, clears_at from status.statuses where user_id in (${sql.join(people)})`.execute(db),
  ])
  const presenceOf = new Map(presences.rows.map((row) => [row.user_id, row.status]))
  const statusOf = new Map(
    statuses.rows.map((row) => [row.user_id, { availability: row.availability, text: row.text, clearsAt: row.clears_at === null ? null : new Date(row.clears_at).toISOString() }]),
  )

  const now = Date.now()
  return groups.map((others) => {
    if (others.length === 0) return
    return groupLabel(
      others.map((id) => ({ name: names[id] ?? '', activity: activityOf(presenceOf.get(id)), status: statusOf.get(id) })),
      now,
    )
  })
}
