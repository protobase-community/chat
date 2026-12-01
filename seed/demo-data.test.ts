import { describe, expect, it } from 'vitest'
import { channels, directMessages, messages, people, seedDay, sentAt } from './demo-data'

describe('the demo conversation', () => {
  const today = new Date('2026-10-27T15:00:00Z')

  it('runs over yesterday and today, in the order it was sent', () => {
    const times = messages.map((message) => sentAt(message, today))
    expect(times).toEqual([...times].sort())
    expect(new Set(times.map((time) => time.slice(0, 10)))).toEqual(new Set(['2026-10-26', '2026-10-27']))
  })

  it('happens in every channel and direct message', () => {
    const places = messages.map((message) => ('channel' in message ? `#${message.channel}` : message.directMessage))
    expect(new Set(places)).toEqual(new Set([...channels.map((channel) => `#${channel.name}`), ...Object.keys(directMessages)]))
  })

  it('keeps the private channel and the direct message to Maya and Sam, so Lena sees neither', () => {
    const privateOnes = channels.filter((channel) => 'members' in channel)
    expect(privateOnes.map((channel) => channel.members)).toEqual([['maya', 'sam']])
    expect(Object.values(directMessages)).toEqual([['maya', 'sam']])
  })

  it('writes each mention as @ and the name of a person it lists', () => {
    for (const message of messages) {
      for (const person of message.mentions ?? []) expect(message.body).toContain(`@${people[person].name}`)
    }
    expect(messages.some((message) => message.mentions?.length)).toBe(true)
  })

  it('answers each reply’s thread, an earlier message of its place outside threads', () => {
    const place = (message: (typeof messages)[number]) => ('channel' in message ? `#${message.channel}` : message.directMessage)
    const replies = messages.filter((message) => message.replyTo !== undefined)
    expect(replies.length).toBeGreaterThan(0)
    for (const reply of replies) {
      const first = messages.slice(0, messages.indexOf(reply)).find((message) => message.body === reply.replyTo)
      expect(first).toBeDefined()
      expect(first!.replyTo).toBeUndefined()
      expect(place(first!)).toBe(place(reply))
    }
  })
})

describe('the day the seed dates the conversation from', () => {
  it('is today once today’s last message is past, and yesterday before it', () => {
    expect(seedDay(new Date('2026-10-27T15:00:00Z')).toISOString()).toBe('2026-10-27T00:00:00.000Z')
    expect(seedDay(new Date('2026-10-27T02:00:00Z')).toISOString()).toBe('2026-10-26T00:00:00.000Z')
  })

  it('never dates a message after the moment the seed runs', () => {
    for (const time of ['02:00', '11:14', '11:15', '23:59']) {
      const now = new Date(`2026-10-27T${time}:00Z`)
      for (const message of messages) expect(sentAt(message, seedDay(now)) <= now.toISOString()).toBe(true)
    }
  })
})
