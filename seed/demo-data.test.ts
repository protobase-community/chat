import { describe, expect, it } from 'vitest'
import { channels, directMessages, messages, people, sentAt } from './demo-data'

describe('the demo conversation', () => {
  const today = new Date('2026-10-27T15:00:00Z')

  it('runs over yesterday and today, in the order it was sent', () => {
    const times = messages.map((message) => sentAt(message, today))
    expect(times).toEqual([...times].sort())
    expect(new Set(times.map((time) => time.slice(0, 10)))).toEqual(new Set(['2026-10-26', '2026-10-27']))
  })

  it('is all sent before the seed runs, so a visitor’s message comes after it', () => {
    const early = new Date('2026-10-27T08:00:00Z')
    const times = messages.map((message) => sentAt(message, early))
    expect(times.every((time) => time < early.toISOString())).toBe(true)
    expect(new Set(times.map((time) => time.slice(0, 10)))).toEqual(new Set(['2026-10-25', '2026-10-26']))
  })

  it('keeps today’s messages on today once the last of them has been sent', () => {
    const latest = messages.filter((message) => message.day === 0).map((message) => message.at).sort().at(-1)!
    const now = new Date(`2026-10-27T${latest}:00Z`)
    expect(messages.filter((message) => message.day === 0).map((message) => sentAt(message, now).slice(0, 10))).toContain('2026-10-27')
    expect(messages.map((message) => sentAt(message, now)).every((time) => time <= now.toISOString())).toBe(true)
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
