import { describe, expect, it } from 'vitest'
import { excerpt, excerptLength, filesAloneText, notificationOf } from './notification'
import type { Conversation } from './told-of'

const launch: Conversation = { kind: 'channel', id: 4, name: 'launch', memberIds: null }
const direct: Conversation = { kind: 'direct_message', id: 7, memberIds: ['maya', 'sam'] }

describe('notificationOf', () => {
  it('names the sender and the channel, and opens the channel', () => {
    const notification = notificationOf({ sender: 'Maya Jansen', body: 'Ready, @Sam Okafor?', threadId: null }, launch, 'mention', 'https://chat.example.com')
    expect(notification).toEqual({ title: 'Maya Jansen mentioned you in #launch', body: 'Ready, @Sam Okafor?', url: 'https://chat.example.com/channels/4' })
  })

  it('names the sender of a direct message, and opens it', () => {
    const notification = notificationOf({ sender: 'Sam Okafor', body: 'Lunch?', threadId: null }, direct, 'direct_message', 'http://localhost:5173')
    expect(notification).toEqual({ title: 'Sam Okafor sent you a direct message', body: 'Lunch?', url: 'http://localhost:5173/direct_messages/7' })
  })
})

describe('notificationOf a group mention or a plain message', () => {
  it('names the group a message mentions', () => {
    const notification = notificationOf({ sender: 'Maya Jansen', body: 'Deploying now', threadId: null }, launch, 'here', 'https://chat.example.com')
    expect(notification).toMatchObject({ title: 'Maya Jansen mentioned @here in #launch', url: 'https://chat.example.com/channels/4' })
  })

  it('names the group a reply mentions, in its thread', () => {
    const notification = notificationOf({ sender: 'Maya Jansen', body: 'Done', threadId: 12 }, launch, 'channel', 'https://chat.example.com')
    expect(notification).toMatchObject({ title: 'Maya Jansen mentioned @channel in a thread in #launch', url: 'https://chat.example.com/channels/4?thread=12' })
  })

  it('says who wrote in the channel to someone who hears of every message', () => {
    const notification = notificationOf({ sender: 'Maya Jansen', body: 'Morning', threadId: null }, launch, 'message', 'https://chat.example.com')
    expect(notification).toMatchObject({ title: 'Maya Jansen wrote in #launch', url: 'https://chat.example.com/channels/4' })
  })
})

describe('notificationOf a reply in a thread', () => {
  it('says a mention is in a thread of the channel, and opens the thread', () => {
    const notification = notificationOf({ sender: 'Maya Jansen', body: 'Done, @Sam Okafor', threadId: 12 }, launch, 'mention', 'https://chat.example.com')
    expect(notification).toMatchObject({ title: 'Maya Jansen mentioned you in a thread in #launch', url: 'https://chat.example.com/channels/4?thread=12' })
  })

  it('tells someone who wrote in the thread that its sender replied there', () => {
    const notification = notificationOf({ sender: 'Maya Jansen', body: 'Shipped', threadId: 12 }, launch, 'thread', 'https://chat.example.com')
    expect(notification).toMatchObject({ title: 'Maya Jansen replied in a thread in #launch', url: 'https://chat.example.com/channels/4?thread=12' })
  })

  it('says it is in a thread of the direct message', () => {
    const notification = notificationOf({ sender: 'Sam Okafor', body: 'Thursday', threadId: 3 }, direct, 'direct_message', 'http://localhost:5173')
    expect(notification).toMatchObject({ title: 'Sam Okafor replied in a thread of your direct message', url: 'http://localhost:5173/direct_messages/7?thread=3' })
  })
})

describe('notificationOf a message of files alone', () => {
  it('says it holds files, having no text to start with', () => {
    const notification = notificationOf({ sender: 'Sam Okafor', body: null, threadId: null }, direct, 'direct_message', 'http://localhost:5173')
    expect(notification.body).toBe(filesAloneText)
  })
})

describe('excerpt', () => {
  it('keeps a short message on one line', () => {
    expect(excerpt('  Hello\n\nthere  ')).toBe('Hello there')
  })

  it('cuts a long one to its start, never inside a character', () => {
    const long = excerpt('👋'.repeat(excerptLength + 5))
    expect(Array.from(long)).toHaveLength(excerptLength)
    expect(long.endsWith('👋…')).toBe(true)
  })
})
