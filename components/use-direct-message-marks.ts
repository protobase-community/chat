import { useList, useMembers, usePresence, useSignedInUser, type Presence, type RecordMark } from '@protobase/ui'
import { groupLabel } from './person-status'

/** As many direct messages as the sidebar lists (config/direct_messages/ui.ts), in its order. */
const listed = { orderBy: 'created_at desc', pageSize: 20, fields: ['id', 'member_ids'] }

/** Someone offline is told of as someone without the chat open, by saying nothing of their activity. */
const activityOf = (presence: Presence | undefined) => (presence === 'offline' ? undefined : presence)

/**
 * The `directMessages` marks of the sidebar (protobase.ui.tsx), beside the unread counts and typing Protobase draws:
 * the other people's presence and status. A one-to-one direct message's row names its other person, whose dot, busy or
 * do not disturb mark and status text Protobase draws beside the title; a group's row, which Protobase draws no person
 * for, says each person's in its tooltip and for screen readers.
 */
export const useDirectMessageMarks = () => {
  const me = useSignedInUser()?.id
  const { member } = useMembers()
  const presence = usePresence()
  const conversations = useList('direct_messages', listed)
  if (conversations.items.length === 0) return

  const marks: Record<string, RecordMark> = {}
  const now = Date.now()
  for (const conversation of conversations.items) {
    const ids = Array.isArray(conversation.member_ids) ? (conversation.member_ids as string[]) : []
    const others = ids.filter((id) => id !== me)
    const key = String(conversation.id)
    if (others.length === 1) {
      marks[key] = { person: others[0] }
      continue
    }
    const people = groupLabel(
      others.map((id) => ({ name: member(id)?.name ?? '', activity: activityOf(presence?.[id]), status: member(id)?.status })),
      now,
    )
    if (people === undefined) continue
    marks[key] = { label: people }
  }
  return marks
}
