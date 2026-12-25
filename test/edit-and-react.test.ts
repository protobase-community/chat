import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startChat, throwawayDatabase } from './chat-server'
import { followRelay } from './relay'
import { ana, ben, dan, makeOrganizations, superuser } from './organizations'

// Editing, deleting and reacting to messages as the running app enforces them, against Postgres: each person edits only
// their own messages and deletes only their own, but a moderator such as the superuser, reacts as themselves only where
// they read, and others hear of it live. Ana, Ben and Dan share Northwind; Dan is not in Ana and Ben's private channel.

type Headers = Record<string, string>
type Who = 'ana' | 'ben' | 'dan' | 'superuser'
let chat: Awaited<ReturnType<typeof startChat>>
let database: Awaited<ReturnType<typeof throwawayDatabase>>
let people: Record<Who, Headers>
let ids: Record<'ana' | 'ben' | 'dan', string>
let general: { id: number }
let plans: { id: number }

const api = (path: string, headers: Headers, init: RequestInit = {}) =>
  fetch(`${chat.url}/api/v1${path}`, { ...init, headers: { ...headers, 'content-type': 'application/json' } })
const send = (method: string, path: string, headers: Headers, body: unknown) => api(path, headers, { method, body: JSON.stringify(body) })
const created = async (answer: Response) => {
  if (answer.status !== 201) throw new Error(`A create answered ${answer.status}: ${await answer.text()}`)
  return answer.json()
}
const say = (who: Who, channel_id: number, body: string) => send('POST', '/messages', people[who], { channel_id, body, mentions: [] }).then(created)
const edit = (who: Who, id: number, body: unknown) => api(`/messages/${id}`, { ...people[who], 'if-match': '*' }, { method: 'PATCH', body: JSON.stringify(body) })
const remove = (who: Who, path: string) => api(path, { ...people[who], 'if-match': '*' }, { method: 'DELETE' })
const react = (who: Who, message_id: number, emoji: string, extra: Record<string, unknown> = {}) =>
  send('POST', '/reactions', people[who], { message_id, emoji, ...extra })
const reactionsOf = async (who: Who, messageId: number) => {
  const answer = await api(`/reactions?filter=${encodeURIComponent(`message_id = ${messageId}`)}`, people[who])
  expect(answer.status).toBe(200)
  return (await answer.json()).items as { id: number; user_id: string; emoji: string }[]
}

beforeAll(async () => {
  database = await throwawayDatabase()
  chat = await startChat(database.databaseUrl)
  const organizations = await makeOrganizations(database.databaseUrl, chat.url)
  people = { ana: await organizations.as(ana), ben: await organizations.as(ben), dan: await organizations.as(dan), superuser: await organizations.as(superuser) }
  ids = organizations.ids
  general = { id: organizations.general.northwind }
  plans = await created(await send('POST', '/channels', people.ana, { name: 'plans', kind: 'private', member_ids: [ids.ben] }))
}, 180_000)

afterAll(async () => {
  await chat?.stop()
  await database?.drop()
})

describe('editing a message', () => {
  it('changes its author’s own message and marks it edited, which the others hear of live', async () => {
    const message = await say('ana', general.id, 'Helo all')
    expect(message.edited_at).toBeNull()
    const live = await followRelay(chat.url, people.ben)
    expect(await live.member(`channels/${general.id}`)).toBe(true)
    const edited = await edit('ana', message.id, { body: 'Hello all' })
    expect(edited.status).toBe(200)
    expect(await live.notice((notice) => notice.resource === 'messages' && notice.key === String(message.id) && notice.kind === 'update')).toBeDefined()
    live.stop()
    const read = await (await api(`/messages/${message.id}`, people.ben)).json()
    expect(read).toMatchObject({ body: 'Hello all' })
    expect(read.edited_at).not.toBeNull()
  }, 40_000)

  it('is refused for anyone else’s message, the superuser’s too', async () => {
    const message = await say('ana', general.id, 'Mine')
    for (const who of ['ben', 'superuser'] as const) expect((await edit(who, message.id, { body: 'Theirs' })).status).toBe(404)
    expect((await (await api(`/messages/${message.id}`, people.ana)).json()).body).toBe('Mine')
  })

  it('keeps a message in its conversation', async () => {
    const message = await say('ana', general.id, 'Stays here')
    expect((await edit('ana', message.id, { channel_id: plans.id })).status).toBe(400)
  })
})

describe('deleting a message', () => {
  it('is refused for anyone else’s message, but to a moderator such as the superuser', async () => {
    const message = await say('ana', general.id, 'Keep this')
    for (const who of ['ben', 'dan'] as const) expect((await remove(who, `/messages/${message.id}`)).status).toBe(404)
    expect((await api(`/messages/${message.id}`, people.ana)).status).toBe(200)
    expect((await remove('superuser', `/messages/${message.id}`)).status).toBe(204)
  })

  it('takes its author’s own message and its reactions away, which the others hear of live', async () => {
    const message = await say('ana', general.id, 'Wrong channel')
    await created(await react('ben', message.id, 'thumbs_up'))
    const live = await followRelay(chat.url, people.ben)
    expect(await live.member(`channels/${general.id}`)).toBe(true)
    expect((await remove('ana', `/messages/${message.id}`)).status).toBe(204)
    expect(await live.notice((notice) => notice.resource === 'messages' && notice.key === String(message.id) && notice.kind === 'delete')).toBeDefined()
    live.stop()
    expect((await api(`/messages/${message.id}`, people.ben)).status).toBe(404)
    expect(await reactionsOf('ben', message.id)).toEqual([])
  }, 40_000)
})

describe('a reaction', () => {
  // Others hear of it over the relay's live query of reactions: by its key where the relay has a changes service, as
  // on a platform; under `protobase dev`, whose relay has none, as the query's call to read again every 30 seconds,
  // after which they read it. Only the changes heard after it was made count, so never the query's join-time one.
  it('is its reactor’s, whoever they say it is of, and others hear of it over the relay', async () => {
    const message = await say('ana', general.id, 'Lunch at noon?')
    const anas = await followRelay(chat.url, people.ana)
    const changes: { resource: string; key: string }[] = []
    const unfollow = anas.client.relay.live({ resources: ['reactions'], onChanges: (each) => changes.push(...each), onResync: () => {} })
    try {
      const reaction = await created(await react('ben', message.id, 'heart'))
      expect(reaction.user_id).toBe(ids.ben)
      const since = changes.length
      const heard = async () => {
        const deadline = Date.now() + 35_000
        let read = since
        while (Date.now() < deadline) {
          const after = changes.slice(read).filter((change) => change.resource === 'reactions')
          read = changes.length
          if (after.some((change) => change.key === String(reaction.id))) return true
          if (after.some((change) => change.key === '') && (await reactionsOf('ana', message.id)).some((each) => each.id === reaction.id)) return true
          await new Promise((resolve) => setTimeout(resolve, 100))
        }
        return false
      }
      expect(await heard()).toBe(true)
    } finally {
      unfollow()
      anas.stop()
    }
    expect((await react('ben', message.id, 'laugh', { user_id: ids.ana })).status).toBe(400)
    expect(await reactionsOf('ana', message.id)).toMatchObject([{ user_id: ids.ben, emoji: 'heart' }])
  }, 45_000)

  it('is one per person, message and emoji', async () => {
    const message = await say('ana', general.id, 'Ship it')
    await created(await react('ben', message.id, 'party'))
    expect((await react('ben', message.id, 'party')).status).toBe(409)
    await created(await react('ana', message.id, 'party'))
    await created(await react('ben', message.id, 'thumbs_up'))
    expect(await reactionsOf('dan', message.id)).toHaveLength(3)
  })

  it('takes only an emoji of the set', async () => {
    const message = await say('ana', general.id, 'Pick one')
    expect((await react('ben', message.id, 'rocket')).status).toBe(400)
  })

  it('is taken back only by its reactor, the superuser not either, and never changed', async () => {
    const message = await say('ana', general.id, 'Mine to react to')
    const reaction = await created(await react('ben', message.id, 'sad'))
    expect((await api(`/reactions/${reaction.id}`, { ...people.ben, 'if-match': '*' }, { method: 'PATCH', body: JSON.stringify({ emoji: 'heart' }) })).status).not.toBe(200)
    for (const who of ['ana', 'superuser'] as const) expect((await remove(who, `/reactions/${reaction.id}`)).status).toBe(404)
    expect((await remove('ben', `/reactions/${reaction.id}`)).status).toBe(204)
    expect(await reactionsOf('ana', message.id)).toEqual([])
  })

  it('stays with a private channel’s members: refused and unseen outside it', async () => {
    const message = await say('ben', plans.id, 'Just us')
    await created(await react('ana', message.id, 'thumbs_up'))
    expect((await react('dan', message.id, 'thumbs_up')).status).toBe(403)
    expect(await reactionsOf('dan', message.id)).toEqual([])
    expect(await reactionsOf('ben', message.id)).toHaveLength(1)
  })
})
