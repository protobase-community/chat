/** The conversation a message is in, as telling people of it needs it. `memberIds` is null for a public channel. */
export type Conversation =
  | { kind: 'channel'; id: number; name: string; memberIds: string[] | null }
  | { kind: 'direct_message'; id: number; memberIds: string[] }

/**
 * Why a person is told of a message, which its notification says: they are another member of its direct message, it
 * mentions them, or it is a reply in a channel's thread they wrote in, its first message or an earlier reply.
 */
export type Reason = 'direct_message' | 'mention' | 'thread'

/** The people told of a message for one reason. */
export type Told = { reason: Reason; userIds: string[] }

/**
 * Who a message tells, before who may read it is checked, each person once and for one reason: in a direct message its
 * other members; in a channel the people it mentions, then, of a reply, the other people who wrote in its thread
 * (`threadWriters`). Of a private channel only its members, and never its author. Reasons nobody is told for are left out.
 */
export const toldOf = (message: { author_id: string; mentions: string[] }, conversation: Conversation, threadWriters: string[] = []): Told[] => {
  const members = conversation.memberIds
  const told = new Set([message.author_id])
  const take = (people: string[]) => {
    const taken = [...new Set(people)].filter((id) => !told.has(id) && (members == null || members.includes(id)))
    for (const id of taken) told.add(id)
    return taken
  }
  const groups: Told[] =
    conversation.kind === 'direct_message'
      ? [{ reason: 'direct_message', userIds: take(conversation.memberIds) }]
      : [
          { reason: 'mention', userIds: take(message.mentions) },
          { reason: 'thread', userIds: take(threadWriters) },
        ]
  return groups.filter((group) => group.userIds.length > 0)
}

/**
 * Whether a new message may tell anyone, read from the message alone: a direct message, a reply in a thread, whose
 * writers may be told, or one that mentions someone besides its author. A channel message of the flow that mentions
 * nobody else tells nobody, so it gets no notification job.
 */
export const mayTellAnyone = (message: { author_id?: unknown; direct_message_id?: unknown; thread_id?: unknown; mentions?: unknown }) =>
  message.direct_message_id != null ||
  message.thread_id != null ||
  (Array.isArray(message.mentions) && message.mentions.some((id) => id !== message.author_id))
