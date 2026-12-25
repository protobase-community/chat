import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startChat, throwawayDatabase } from './chat-server'
import { followRelay } from './relay'
import { ana, ben, cara, makeOrganizations } from './organizations'

// The chat's rules as the running app enforces them, against Postgres: who a message is from, which organization sees
// what, which channel a message may go into, and who hears of a new one.

type Headers = Record<string, string>
let chat: Awaited<ReturnType<typeof startChat>>
let database: Awaited<ReturnType<typeof throwawayDatabase>>
let people: Record<'ana' | 'ben' | 'cara', Headers>
let ids: Record<'ana' | 'ben' | 'cara', string>
let general: number
let southwindGeneral: number

const api = (path: string, headers: Headers, init: RequestInit = {}) =>
  fetch(`${chat.url}/api/v1${path}`, { ...init, headers: { ...headers, 'content-type': 'application/json' } })
const post = (path: string, headers: Headers, body: unknown) => api(path, headers, { method: 'POST', body: JSON.stringify(body) })

beforeAll(async () => {
  database = await throwawayDatabase()
  chat = await startChat(database.databaseUrl)
  const organizations = await makeOrganizations(database.databaseUrl, chat.url)
  people = { ana: await organizations.as(ana), ben: await organizations.as(ben), cara: await organizations.as(cara) }
  ids = organizations.ids
  general = organizations.general.northwind
  southwindGeneral = organizations.general.southwind
}, 180_000)

afterAll(async () => {
  await chat?.stop()
  await database?.drop()
})

describe('a message', () => {
  it('is from the person who posts it', async () => {
    const posted = await post('/messages', people.ben, { channel_id: general, body: 'Hello', mentions: [] })
    expect(posted.status).toBe(201)
    const message = await posted.json()
    expect(message.author_id).toBe(ids.ben)
    expect((await (await api(`/messages/${message.id}`, people.ana)).json()).author_id).toBe(ids.ben)
  })

  it('cannot name its author', async () => {
    const posted = await post('/messages', people.ben, { channel_id: general, body: 'As Ana', mentions: [], author_id: 'someone-else' })
    expect(posted.status).toBe(400)
  })

  it('keeps the people it mentions', async () => {
    const posted = await post('/messages', people.ana, { channel_id: general, body: '@Ben Adeyemi look', mentions: [ids.ben] })
    expect(posted.status).toBe(201)
    expect((await posted.json()).mentions).toEqual([ids.ben])
  })

  it('mentions nobody when it gives no mentions, as the create form does', async () => {
    const posted = await post('/messages', people.ana, { channel_id: general, body: 'From the form' })
    expect(posted.status).toBe(201)
    expect((await posted.json()).mentions).toEqual([])
  })

  it('refuses mentions that are not a list of user ids', async () => {
    for (const mentions of ['ben-id', [1], Array.from({ length: 21 }, (_, index) => `id-${index}`)]) {
      expect((await post('/messages', people.ana, { channel_id: general, body: 'Hm', mentions })).status).toBe(400)
    }
  })

  it('goes only into a channel of its own organization that exists', async () => {
    expect((await post('/messages', people.cara, { channel_id: general, body: 'Hi from Southwind', mentions: [] })).status).toBe(403)
    expect((await post('/messages', people.ana, { channel_id: 999_999, body: 'Into nothing', mentions: [] })).status).toBe(403)
  })
})

describe('another organization', () => {
  it('neither lists nor reads the channels and messages', async () => {
    const channels = await (await api('/channels', people.cara)).json()
    expect(channels.items.map((channel: { id: number }) => channel.id)).toEqual([southwindGeneral])
    expect((await api(`/channels/${general}`, people.cara)).status).toBe(404)
    const messages = await (await api(`/messages?filter=${encodeURIComponent(`channel_id = ${general}`)}`, people.cara)).json()
    expect(messages.items).toEqual([])
  })

  it('has channels of its own, of the same name', async () => {
    const theirs = await (await api(`/channels/${southwindGeneral}`, people.cara)).json()
    expect(theirs.name).toBe('general')
    const names = (await (await api('/channels', people.ana)).json()).items.map((channel: { name: string }) => channel.name)
    expect(names).toEqual(['general'])
  })
})

describe('a channel', () => {
  it('is from the person who starts it, who cannot name another', async () => {
    const channel = await (await api(`/channels/${general}`, people.ben)).json()
    expect(channel.author_id).toBe(ids.ana)
    expect((await post('/channels', people.ben, { name: 'random', author_id: 'someone-else' })).status).toBe(400)
  })
})

describe('the PostgREST-compatible API', () => {
  it('is not served, so nothing writes around the access rules', async () => {
    const answer = await fetch(`${chat.url}/api/sb/rest/v1/messages`, { headers: people.ana })
    expect(answer.status).toBe(404)
  })
})

describe('the realtime relay', () => {
  it('tells the whole organization of a new message in a public channel, with its mentions, and no one else', async () => {
    const bens = await followRelay(chat.url, people.ben)
    const caras = await followRelay(chat.url, people.cara)
    expect(await bens.member(`channels/${general}`)).toBe(true)
    expect(await caras.member(`channels/${southwindGeneral}`)).toBe(true)
    const posted = await (await post('/messages', people.ana, { channel_id: general, body: 'Live?', mentions: [ids.ben] })).json()
    const heard = await bens.notice((notice) => notice.resource === 'messages' && notice.key === String(posted.id))
    expect(heard).toMatchObject({ kind: 'create', channel: `channels/${general}`, mentions: [ids.ben] })
    expect(await caras.notice((notice) => notice.resource === 'messages', 3_000)).toBeUndefined()
    bens.stop()
    caras.stop()
  }, 30_000)
})
