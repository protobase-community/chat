import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startChat, throwawayDatabase } from './chat-server'
import { ana, ben, dan, makeOrganizations, superuser } from './organizations'

// Read positions as the running app keeps them, against Postgres: each person reads and moves only their own
// position, which Protobase counts the sidebar's unread messages from, among the messages they may read. Ana, Ben and
// Dan share Northwind; Dan is not in Ana and Ben's private channel.

type Headers = Record<string, string>
type Who = 'ana' | 'ben' | 'dan' | 'superuser'
let chat: Awaited<ReturnType<typeof startChat>>
let database: Awaited<ReturnType<typeof throwawayDatabase>>
let people: Record<Who, Headers>
let ids: Record<'ana' | 'ben' | 'dan', string>
let generalId: number

const api = (path: string, headers: Headers, init: RequestInit = {}) =>
  fetch(`${chat.url}/api/v1${path}`, { ...init, headers: { ...headers, 'content-type': 'application/json' } })
const send = (method: string, path: string, headers: Headers, body: unknown) => api(path, headers, { method, body: JSON.stringify(body) })
const created = async (answer: Response) => {
  if (answer.status !== 201) throw new Error(`A create answered ${answer.status}: ${await answer.text()}`)
  return answer.json()
}

beforeAll(async () => {
  database = await throwawayDatabase()
  chat = await startChat(database.databaseUrl)
  const organizations = await makeOrganizations(database.databaseUrl, chat.url)
  people = { ana: await organizations.as(ana), ben: await organizations.as(ben), dan: await organizations.as(dan), superuser: await organizations.as(superuser) }
  ids = organizations.ids
  generalId = organizations.general.northwind
}, 180_000)

afterAll(async () => {
  await chat?.stop()
  await database?.drop()
})

describe('a read position', () => {
  let general: { id: number }
  let position: { id: number; user_id: string }

  beforeAll(async () => {
    general = { id: generalId }
    position = await created(await send('POST', '/read_positions', people.ana, { channel_id: general.id, last_read_id: 5 }))
  })

  it('is its reader’s, whoever they say it is of', async () => {
    expect(position.user_id).toBe(ids.ana)
    expect((await send('POST', '/read_positions', people.ben, { channel_id: general.id, last_read_id: 1, user_id: ids.ana })).status).toBe(400)
  })

  it('is neither read nor moved by anyone else, the superuser included', async () => {
    for (const who of ['ben', 'superuser'] as const) {
      const listed = await (await api('/read_positions', people[who])).json()
      expect(listed.items).toEqual([])
      expect((await api(`/read_positions/${position.id}`, people[who])).status).toBe(404)
      const moved = await api(`/read_positions/${position.id}`, { ...people[who], 'if-match': '*' }, { method: 'PATCH', body: JSON.stringify({ last_read_id: 0 }) })
      expect(moved.status).toBe(404)
    }
    expect((await (await api(`/read_positions/${position.id}`, people.ana)).json()).last_read_id).toBe(5)
  })

  it('only moves forward', async () => {
    const move = (last_read_id: number) =>
      api(`/read_positions/${position.id}`, { ...people.ana, 'if-match': '*' }, { method: 'PATCH', body: JSON.stringify({ last_read_id }) })
    expect((await (await move(9)).json()).last_read_id).toBe(9)
    expect((await (await move(3)).json()).last_read_id).toBe(9)
  })

  it('is one per person and conversation', async () => {
    expect((await send('POST', '/read_positions', people.ana, { channel_id: general.id, last_read_id: 1 })).status).toBe(409)
    expect((await send('POST', '/read_positions', people.ben, { channel_id: general.id, last_read_id: 1 })).status).toBe(201)
  })

  it('is kept only in a conversation its reader may read', async () => {
    const plans = await created(await send('POST', '/channels', people.ana, { name: 'plans', kind: 'private', member_ids: [ids.ben] }))
    expect((await send('POST', '/read_positions', people.dan, { channel_id: plans.id, last_read_id: 1 })).status).toBe(403)
  })
})

describe('the messages someone counts', () => {
  it('leave out a private channel’s for someone outside it, though they name the channel', async () => {
    const lobby = await created(await send('POST', '/channels', people.ana, { name: 'lobby' }))
    const plans = await created(await send('POST', '/channels', people.ana, { name: 'secret-plans', kind: 'private', member_ids: [ids.ben] }))
    for (const channel of [lobby, plans]) await created(await send('POST', '/messages', people.ana, { channel_id: channel.id, body: 'Hello', mentions: [] }))
    const counted = async (who: 'ben' | 'dan') => {
      const filter = encodeURIComponent(`channel_id = ${lobby.id} OR channel_id = ${plans.id}`)
      const answer = await api(`/messages:aggregate?group_by=channel_id&filter=${filter}`, people[who])
      expect(answer.status).toBe(200)
      const { groups } = (await answer.json()) as { groups: { value: number; count: number }[] }
      return groups.map((group) => group.value).sort((a, b) => a - b)
    }
    expect(await counted('dan')).toEqual([lobby.id])
    expect(await counted('ben')).toEqual([lobby.id, plans.id].sort((a, b) => a - b))
  })
})
