import { describe, expect, it } from 'vitest'
import { mayTellAnyone, toldOf, type Conversation } from './told-of'

const general: Conversation = { kind: 'channel', id: 1, name: 'general', memberIds: null }
const launch: Conversation = { kind: 'channel', id: 2, name: 'launch', memberIds: ['maya', 'sam'] }
const direct: Conversation = { kind: 'direct_message', id: 3, memberIds: ['maya', 'sam', 'lena'] }

describe('toldOf', () => {
  it('tells everyone a channel message mentions, and not its author', () => {
    expect(toldOf({ author_id: 'maya', mentions: ['sam', 'lena', 'maya'] }, general)).toEqual([{ reason: 'mention', userIds: ['sam', 'lena'] }])
  })

  it('tells nobody of a channel message that mentions nobody', () => {
    expect(toldOf({ author_id: 'maya', mentions: [] }, general)).toEqual([])
  })

  it('tells only the members of a private channel it mentions', () => {
    expect(toldOf({ author_id: 'maya', mentions: ['lena'] }, launch)).toEqual([])
    expect(toldOf({ author_id: 'maya', mentions: ['sam', 'lena'] }, launch)).toEqual([{ reason: 'mention', userIds: ['sam'] }])
  })

  it('tells the other members of a direct message, each once, and nobody outside it', () => {
    expect(toldOf({ author_id: 'sam', mentions: ['lena', 'dan'] }, direct)).toEqual([{ reason: 'direct_message', userIds: ['maya', 'lena'] }])
  })
})

describe('toldOf a reply in a channel thread', () => {
  it('tells the others who wrote in the thread, and not its author', () => {
    expect(toldOf({ author_id: 'maya', mentions: [] }, general, ['sam', 'maya', 'lena'])).toEqual([{ reason: 'thread', userIds: ['sam', 'lena'] }])
  })

  it('tells a writer it mentions once, of the mention', () => {
    expect(toldOf({ author_id: 'maya', mentions: ['sam', 'dan'] }, general, ['sam', 'lena'])).toEqual([
      { reason: 'mention', userIds: ['sam', 'dan'] },
      { reason: 'thread', userIds: ['lena'] },
    ])
  })

  it('tells only the writers who are still members of a private channel', () => {
    expect(toldOf({ author_id: 'maya', mentions: [] }, launch, ['sam', 'lena'])).toEqual([{ reason: 'thread', userIds: ['sam'] }])
  })

  it('of a direct message tells its other members as a direct message', () => {
    expect(toldOf({ author_id: 'sam', mentions: [] }, direct, ['maya'])).toEqual([{ reason: 'direct_message', userIds: ['maya', 'lena'] }])
  })
})

describe('mayTellAnyone', () => {
  it('passes a direct message and a channel message that mentions someone else', () => {
    expect(mayTellAnyone({ author_id: 'maya', direct_message_id: 3, mentions: [] })).toBe(true)
    expect(mayTellAnyone({ author_id: 'maya', direct_message_id: null, mentions: ['maya', 'sam'] })).toBe(true)
  })

  it('passes a reply in a thread, whose writers may be told', () => {
    expect(mayTellAnyone({ author_id: 'maya', direct_message_id: null, thread_id: 9, mentions: [] })).toBe(true)
  })

  it('leaves out a channel message of the flow that mentions nobody but its author', () => {
    expect(mayTellAnyone({ author_id: 'maya', direct_message_id: null, thread_id: null, mentions: [] })).toBe(false)
    expect(mayTellAnyone({ author_id: 'maya', direct_message_id: null, mentions: ['maya'] })).toBe(false)
  })
})
