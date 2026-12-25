import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startChat, throwawayDatabase } from './chat-server'
import { followRelay } from './relay'
import { ana, ben, cara, dan, makeOrganizations } from './organizations'

// Presence and typing over the realtime relay, as the running app gives them out, against Postgres: a public channel
// reaches its whole organization, a private channel and a direct message their people alone, and each person's presence
// is kept in their own record and told to the people they share a channel with. Ana, Ben and Dan share Northwind; Dan
// is not in Ana and Ben's private channel; Cara is in Southwind.

type Headers = Record<string, string>
type Who = 'ana' | 'ben' | 'cara' | 'dan'
type Follower = Awaited<ReturnType<typeof followRelay>>
let chat: Awaited<ReturnType<typeof startChat>>
let database: Awaited<ReturnType<typeof throwawayDatabase>>
let people: Record<Who, Headers>
let ids: Record<Who, string>
let general: number

const api = (path: string, who: Who, init: RequestInit = {}) =>
  fetch(`${chat.url}/api/v1${path}`, { ...init, headers: { ...people[who], 'content-type': 'application/json' } })
const created = async (answer: Response) => {
  if (answer.status !== 201) throw new Error(`A create answered ${answer.status}: ${await answer.text()}`)
  return (await answer.json()) as Record<string, unknown>
}
const typing = { typing: true, thread: null }
/**
 * `outsider` asks the relay to join `channel` themselves, as a client that wants in would, and is refused: the socket
 * stays out of it, and the client sends nothing there.
 */
const refusedJoin = async (outsider: Follower, channel: string) => {
  const leave = outsider.client.relay.join(channel)
  expect(await outsider.member(channel, 2_000)).toBe(false)
  leave()
  await expect(outsider.client.relay.send(channel, 'typing', typing)).rejects.toThrow()
}
/** Waits until each of `followers` joined `channel`, so what is sent there reaches them. */
const allJoined = async (channel: string, followers: Follower[]) => {
  for (const follower of followers) expect(await follower.member(channel)).toBe(true)
}

beforeAll(async () => {
  database = await throwawayDatabase()
  chat = await startChat(database.databaseUrl)
  const organizations = await makeOrganizations(database.databaseUrl, chat.url)
  people = { ana: await organizations.as(ana), ben: await organizations.as(ben), cara: await organizations.as(cara), dan: await organizations.as(dan) }
  ids = organizations.ids
  general = organizations.general.northwind
}, 180_000)

afterAll(async () => {
  await chat?.stop()
  await database?.drop()
})

describe('typing', () => {
  it('in a public channel reaches its whole organization, and nobody of another', async () => {
    const [anas, bens, dans, caras] = [await followRelay(chat.url, people.ana), await followRelay(chat.url, people.ben), await followRelay(chat.url, people.dan), await followRelay(chat.url, people.cara)]
    try {
      await allJoined(`channels/${general}`, [anas, bens, dans])
      await anas.client.relay.send(`channels/${general}`, 'typing', typing)
      for (const listener of [bens, dans]) {
        expect(await listener.event((event) => event.event === 'typing')).toMatchObject({ channel: `channels/${general}`, from: { user: ids.ana }, payload: typing })
      }
      await refusedJoin(caras, `channels/${general}`)
      expect(caras.events).toEqual([])
    } finally {
      for (const listener of [anas, bens, dans, caras]) listener.stop()
    }
  }, 30_000)

  it('in a private channel reaches its members, and someone outside it can neither send nor hear it', async () => {
    const plans = await created(await api('/channels', 'ana', { method: 'POST', body: JSON.stringify({ name: 'plans', kind: 'private', member_ids: [ids.ben] }) }))
    const channel = `channels/${plans.id}`
    const [anas, bens, dans] = [await followRelay(chat.url, people.ana), await followRelay(chat.url, people.ben), await followRelay(chat.url, people.dan)]
    try {
      await allJoined(channel, [anas, bens])
      await refusedJoin(dans, channel)
      // Nor does the app's own broadcast take it from him.
      const overHttp = await fetch(`${chat.url}/api/channels/channels/${plans.id}/broadcast`, {
        method: 'POST',
        headers: { ...people.dan, 'content-type': 'application/json' },
        body: JSON.stringify({ event: 'typing', payload: typing }),
      })
      expect(overHttp.status).toBe(404)
      await anas.client.relay.send(channel, 'typing', typing)
      expect(await bens.event((event) => event.event === 'typing')).toMatchObject({ channel, from: { user: ids.ana }, payload: typing })
      expect(await dans.event((event) => event.channel === channel, 2_000)).toBeUndefined()
    } finally {
      for (const listener of [anas, bens, dans]) listener.stop()
    }
  }, 30_000)

  it('in a new direct message reaches its people at once, and none but them', async () => {
    const [anas, bens, dans] = [await followRelay(chat.url, people.ana), await followRelay(chat.url, people.ben), await followRelay(chat.url, people.dan)]
    try {
      const between = await created(await api('/direct_messages', 'ben', { method: 'POST', body: JSON.stringify({ member_ids: [ids.ana] }) }))
      const channel = `direct_messages/${between.id}`
      expect(await anas.joined(channel)).toBe(channel)
      expect(await bens.joined(channel)).toBe(channel)
      await bens.client.relay.send(channel, 'typing', typing)
      expect(await anas.event((event) => event.event === 'typing')).toMatchObject({ channel, from: { user: ids.ben }, payload: typing })
      await refusedJoin(dans, channel)
      expect(dans.events).toEqual([])
    } finally {
      for (const listener of [anas, bens, dans]) listener.stop()
    }
  }, 30_000)
})

describe('presence', () => {
  const statusOf = async (who: Who, of: Who) => {
    const answer = await api(`/presences/${ids[of]}`, who)
    return answer.status === 200 ? ((await answer.json()) as { status: string }).status : answer.status
  }
  const until = async (check: () => Promise<unknown>, expected: unknown, ms = 15_000) => {
    const deadline = Date.now() + ms
    let last = await check()
    while (last !== expected && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 200))
      last = await check()
    }
    return last
  }
  const changeOf = (user: string, status: string) => (each: { channel: string; event: string; payload: Record<string, unknown> }) =>
    each.channel === 'people' && each.event === 'presence_changed' && each.payload.user === user && each.payload.status === status

  it('is kept as the relay reports it, read by the person alone, and told to their organization and nobody of another', async () => {
    const [bens, caras] = [await followRelay(chat.url, people.ben), await followRelay(chat.url, people.cara)]
    const anas = await followRelay(chat.url, people.ana)
    try {
      expect(await until(() => statusOf('ana', 'ana'), 'online')).toBe('online')
      anas.client.relay.presence('away')
      expect(await until(() => statusOf('ana', 'ana'), 'away')).toBe('away')
      expect(await bens.heard(changeOf(ids.ana, 'away'))).toMatchObject({ payload: { user: ids.ana, status: 'away' } })
      expect(await caras.heard((each) => each.event === 'presence_changed' && each.payload.user === ids.ana, 2_000)).toBeUndefined()
      expect(await statusOf('ben', 'ana')).toBe(404)
      expect(await statusOf('cara', 'ana')).toBe(404)
    } finally {
      for (const listener of [anas, bens, caras]) listener.stop()
    }
  }, 40_000)

  it('is read by the people a page shows, as the page asks for it, each reading only their own', async () => {
    const anas = await followRelay(chat.url, people.ana)
    const shown = (who: Who) => {
      const filter = `in(user_id, ${JSON.stringify(ids.ana)}, ${JSON.stringify(ids.ben)})`
      return api(`/presences?filter=${encodeURIComponent(filter)}&fields=user_id,status,since`, who)
    }
    const users = async (answer: Response) => {
      expect(answer.status).toBe(200)
      return ((await answer.json()) as { items: { user_id: string }[] }).items.map((item) => item.user_id)
    }
    try {
      expect(await until(() => statusOf('ana', 'ana'), 'online')).toBe('online')
      expect(await users(await shown('ana'))).toEqual([ids.ana])
      expect(await users(await shown('ben'))).not.toContain(ids.ana)
    } finally {
      anas.stop()
    }
  }, 40_000)
})
