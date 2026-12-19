import { existsSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { channels } from './channels/data'
import { channelsView } from './channels/ui'
import { directMessages } from './direct_messages/data'
import { directMessagesView } from './direct_messages/ui'
import { messages } from './messages/data'
import { messagesView } from './messages/ui'

// A view sees the resource's reader fields among its fields, as the server gives them to it: the direct messages' marks
// read two (direct_messages/data.ts).
const direct = directMessages.toModel()
const directAsViewed = { ...direct, fields: { ...direct.fields, ...direct.readers } }

// A conversation page opens its call at the API function its `call` names, which a missing file would answer with 404.
describe('a conversation record page', () => {
  it.each([
    ['channels', channelsView.toModel(channels.toModel()).record, 'channel_id'],
    ['direct messages', directMessagesView.toModel(directAsViewed).record, 'direct_message_id'],
  ])('of %s is the conversation of its messages, with a call function the app serves', (_, record, field) => {
    const conversation = record && 'conversation' in record ? record.conversation : undefined
    expect(conversation).toMatchObject({ resource: 'messages', field })
    expect(existsSync(new URL(`../functions/${conversation!.call}.ts`, import.meta.url))).toBe(true)
  })
})

// A search result opens where the message was written: the first conversation its fields name.
describe('a message record page', () => {
  it('opens in its channel, else in its direct message, keyed by its own fields', () => {
    const opens = messagesView.toModel(messages.toModel()).recordOpens
    expect(opens).toEqual([
      { kind: 'record', resource: channels.toModel().name, key: '{{channel_id}}' },
      { kind: 'record', resource: directMessages.toModel().name, key: '{{direct_message_id}}' },
    ])
    expect(Object.keys(messages.toModel().fields)).toEqual(expect.arrayContaining(['channel_id', 'direct_message_id']))
  })
})
