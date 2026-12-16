import { describe, expect, it } from 'vitest'
import type { NotificationSetting } from '../notification_settings/data'
import { hears, toldOf, type Audience, type Conversation, type NewMessage } from './told-of'

const general: Conversation = { kind: 'channel', id: 1, name: 'general', memberIds: null }
const launch: Conversation = { kind: 'channel', id: 2, name: 'launch', memberIds: ['maya', 'sam'] }
const direct: Conversation = { kind: 'direct_message', id: 3, memberIds: ['maya', 'sam', 'lena'] }

const by = (author: string, fields: Partial<NewMessage> = {}): NewMessage => ({ author_id: author, mentions: [], groups: [], threadId: null, ...fields })
const nobody: Audience = { people: [], online: [], threadWriters: [], settings: new Map() }
const audience = (fields: Partial<Omit<Audience, 'settings'>> & { settings?: Record<string, NotificationSetting> } = {}): Audience => ({
  ...nobody,
  ...fields,
  settings: new Map(Object.entries(fields.settings ?? {})),
})
const muted: NotificationSetting = { level: 'mentions', muted: true }
const all: NotificationSetting = { level: 'all', muted: false }
const nothing: NotificationSetting = { level: 'nothing', muted: false }

describe('toldOf', () => {
  it('tells everyone a channel message mentions, and not its author', () => {
    expect(toldOf(by('maya', { mentions: ['sam', 'lena', 'maya'] }), general, nobody)).toEqual([{ reason: 'mention', userIds: ['sam', 'lena'] }])
  })

  it('tells nobody of a channel message that mentions nobody', () => {
    expect(toldOf(by('maya'), general, nobody)).toEqual([])
  })

  it('tells only the members of a private channel it mentions', () => {
    expect(toldOf(by('maya', { mentions: ['lena'] }), launch, nobody)).toEqual([])
    expect(toldOf(by('maya', { mentions: ['sam', 'lena'] }), launch, nobody)).toEqual([{ reason: 'mention', userIds: ['sam'] }])
  })

  it('tells the other members of a direct message, each once, and nobody outside it', () => {
    expect(toldOf(by('sam', { mentions: ['lena', 'dan'] }), direct, nobody)).toEqual([{ reason: 'direct_message', userIds: ['maya', 'lena'] }])
  })
})

describe('toldOf a reply in a channel thread', () => {
  it('tells the others who wrote in the thread, and not its author', () => {
    expect(toldOf(by('maya', { threadId: 9 }), general, audience({ threadWriters: ['sam', 'maya', 'lena'] }))).toEqual([{ reason: 'thread', userIds: ['sam', 'lena'] }])
  })

  it('tells a writer it mentions once, of the mention', () => {
    expect(toldOf(by('maya', { mentions: ['sam', 'dan'], threadId: 9 }), general, audience({ threadWriters: ['sam', 'lena'] }))).toEqual([
      { reason: 'mention', userIds: ['sam', 'dan'] },
      { reason: 'thread', userIds: ['lena'] },
    ])
  })

  it('tells only the writers who are still members of a private channel', () => {
    expect(toldOf(by('maya', { threadId: 9 }), launch, audience({ threadWriters: ['sam', 'lena'] }))).toEqual([{ reason: 'thread', userIds: ['sam'] }])
  })

  it('of a direct message tells its other members as a direct message', () => {
    expect(toldOf(by('sam', { threadId: 9 }), direct, audience({ threadWriters: ['maya'] }))).toEqual([{ reason: 'direct_message', userIds: ['maya', 'lena'] }])
  })
})

describe('toldOf @channel and @here', () => {
  const people = ['maya', 'sam', 'lena', 'dan']

  it('tells everyone in the channel of @channel, and not its author', () => {
    expect(toldOf(by('maya', { groups: ['channel'] }), general, audience({ people }))).toEqual([{ reason: 'channel', userIds: ['sam', 'lena', 'dan'] }])
  })

  it('tells only those online of @here', () => {
    expect(toldOf(by('maya', { groups: ['here'] }), general, audience({ people, online: ['maya', 'lena'] }))).toEqual([{ reason: 'here', userIds: ['lena'] }])
  })

  it('tells someone it also mentions by name once, of the mention', () => {
    expect(toldOf(by('maya', { mentions: ['sam'], groups: ['channel', 'here'] }), general, audience({ people, online: ['sam', 'lena'] }))).toEqual([
      { reason: 'mention', userIds: ['sam'] },
      { reason: 'channel', userIds: ['lena', 'dan'] },
    ])
  })

  it('reaches only the members of a private channel', () => {
    expect(toldOf(by('maya', { groups: ['channel'] }), launch, audience({ people }))).toEqual([{ reason: 'channel', userIds: ['sam'] }])
  })

  it('reaches nobody who muted the channel or set it to nothing', () => {
    const settings = { sam: muted, lena: nothing }
    expect(toldOf(by('maya', { groups: ['channel'] }), general, audience({ people, settings }))).toEqual([{ reason: 'channel', userIds: ['dan'] }])
  })
})

describe('toldOf by notification setting', () => {
  it('tells those at all of every message of the flow, and nobody else of one that mentions nobody', () => {
    expect(toldOf(by('maya'), general, audience({ settings: { sam: all, lena: nothing, maya: all } }))).toEqual([{ reason: 'message', userIds: ['sam'] }])
  })

  it('tells those at all of a reply only if they wrote in its thread', () => {
    expect(toldOf(by('maya', { threadId: 9 }), general, audience({ settings: { sam: all } }))).toEqual([])
    expect(toldOf(by('maya', { threadId: 9 }), general, audience({ threadWriters: ['sam'], settings: { sam: all } }))).toEqual([{ reason: 'thread', userIds: ['sam'] }])
  })

  it('tells someone at all who is mentioned of the mention', () => {
    expect(toldOf(by('maya', { mentions: ['sam'] }), general, audience({ settings: { sam: all, lena: all } }))).toEqual([
      { reason: 'mention', userIds: ['sam'] },
      { reason: 'message', userIds: ['lena'] },
    ])
  })

  it('tells only the members of a private channel at all', () => {
    expect(toldOf(by('maya'), launch, audience({ settings: { sam: all, lena: all } }))).toEqual([{ reason: 'message', userIds: ['sam'] }])
  })

  it('tells nobody who muted a channel or set it to nothing of a mention or a thread reply', () => {
    const settings = { sam: muted, lena: nothing }
    expect(toldOf(by('maya', { mentions: ['sam', 'lena'] }), general, audience({ settings }))).toEqual([])
    expect(toldOf(by('maya', { threadId: 9 }), general, audience({ threadWriters: ['sam', 'lena'], settings }))).toEqual([])
  })

  it('tells nobody who muted a direct message or set it to nothing, and the others at mentions of every message', () => {
    expect(toldOf(by('sam'), direct, audience({ settings: { maya: muted, lena: { level: 'mentions', muted: false } } }))).toEqual([{ reason: 'direct_message', userIds: ['lena'] }])
    expect(toldOf(by('sam'), direct, audience({ settings: { maya: nothing, lena: muted } }))).toEqual([])
  })
})

describe('hears', () => {
  it('lets all hear every reason, mentions all but plain messages, and nothing or muted none', () => {
    const reasons = ['direct_message', 'mention', 'channel', 'here', 'thread', 'message'] as const
    expect(reasons.filter((reason) => hears(all, reason))).toEqual(reasons)
    expect(reasons.filter((reason) => hears({ level: 'mentions', muted: false }, reason))).toEqual(['direct_message', 'mention', 'channel', 'here', 'thread'])
    expect(reasons.filter((reason) => hears(nothing, reason))).toEqual([])
    expect(reasons.filter((reason) => hears({ level: 'all', muted: true }, reason))).toEqual([])
  })
})
