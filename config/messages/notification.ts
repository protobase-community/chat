import { appPath } from '@protobase/schema'
import type { Conversation, Reason } from './told-of'

/** The most characters of a message a notification shows, its start. */
export const excerptLength = 120

/** The start of a message on one line: its first `excerptLength` characters, with `…` when it goes on. */
export const excerpt = (body: string) => {
  const characters = Array.from(body.replace(/\s+/g, ' ').trim())
  if (characters.length <= excerptLength) return characters.join('')
  return `${characters.slice(0, excerptLength - 1).join('').trimEnd()}…`
}

/**
 * The conversation's page, the standard record page of its channel or direct message, with the thread of `threadId`, a
 * reply's first message, open beside it.
 */
export const conversationPath = (conversation: Conversation, threadId: number | null) =>
  appPath({
    kind: 'record',
    resource: conversation.kind === 'channel' ? 'channels' : 'direct_messages',
    key: conversation.id,
    ...(threadId != null && { thread: String(threadId) }),
  })

/** What a notification says of a message of files alone, which has no text to show the start of. */
export const filesAloneText = 'Sent files'

/** A message as a notification tells of it: who sent it, its body, and of a reply its thread's first message. */
export type ToldMessage = { sender: string; body: string | null; threadId: number | null }

/** Who sent a message where, whether as a reply in a thread, and why the person is told. */
const titleOf = (message: ToldMessage, conversation: Conversation, reason: Reason) => {
  const reply = message.threadId != null
  if (conversation.kind === 'direct_message') return reply ? `${message.sender} replied in a thread of your direct message` : `${message.sender} sent you a direct message`
  const place = `${reply ? 'a thread in ' : ''}#${conversation.name}`
  if (reason === 'thread') return `${message.sender} replied in a thread in #${conversation.name}`
  if (reason === 'message') return `${message.sender} wrote in #${conversation.name}`
  if (reason === 'channel' || reason === 'here') return `${message.sender} mentioned @${reason} in ${place}`
  return `${message.sender} mentioned you in ${place}`
}

/**
 * What a person is told of a message, for `reason`: who sent it where, its start or that it holds files alone (a null
 * body), and a link to the conversation on `origin`, with a reply's thread open.
 */
export const notificationOf = (message: ToldMessage, conversation: Conversation, reason: Reason, origin: string) => ({
  title: titleOf(message, conversation, reason),
  body: message.body === null ? filesAloneText : excerpt(message.body),
  url: new URL(conversationPath(conversation, message.threadId), origin).href,
})
