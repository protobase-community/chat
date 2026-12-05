import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startChat, throwawayDatabase } from './chat-server'
import { followRelay } from './relay'
import { ana, ben, cara, dan, makeWorkspaces } from './workspaces'

// Presence and typing over the realtime relay, as the running app gives them out, against Postgres: a public channel
// reaches its whole workspace, a private channel and a direct message their people alone, and each person's presence
// is kept in their own record. Ana, Ben and Dan share Northwind; Dan is not in Ana and Ben's private channel; Cara is in
// Southwind.

type Headers = Record<string, string>
type Who = 'ana' | 'ben' | 'cara' | 'dan'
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

beforeAll(async () => {
  database = await throwawayDatabase()
  chat = await startChat(database.databaseUrl)
  const workspaces = await makeWorkspaces(database.databaseUrl, chat.url)
  people = { ana: await workspaces.as(ana), ben: await workspaces.as(ben), cara: await workspaces.as(cara), dan: await workspaces.as(dan) }
  ids = workspaces.ids
  general = workspaces.general.northwind
}, 180_000)

afterAll(async () => {
  await chat?.stop()
  await database?.drop()
})

describe('typing', () => {
  it('in a public channel reaches its whole workspace, and nobody of another', async () => {
    const [anas, bens, dans, caras] = [await followRelay(chat.url, people.ana), await followRelay(chat.url, people.ben), await followRelay(chat.url, people.dan), await followRelay(chat.url, people.cara)]
    try {
      await anas.client.relay.send(`channels/${general}`, 'typing', typing)
      for (const listener of [bens, dans]) {
        expect(await listener.event((event) => event.event === 'typing')).toMatchObject({ channel: `channels/${general}`, from: { user: ids.ana }, payload: typing })
      }
      await expect(caras.client.relay.send(`channels/${general}`, 'typing', typing)).rejects.toThrow()
      expect(caras.events).toEqual([])
    } finally {
      for (const listener of [anas, bens, dans, caras]) listener.stop()
    }
  }, 30_000)

  it('in a private channel reaches its members, and someone outside it can neither send nor hear it', async () => {
    const plans = await created(await api('/channels', 'ana', { method: 'POST', body: JSON.stringify({ name: 'plans', kind: 'private', member_ids: [ids.ben] }) }))
    const [anas, bens, dans] = [await followRelay(chat.url, people.ana), await followRelay(chat.url, people.ben), await followRelay(chat.url, people.dan)]
    try {
      await expect(dans.client.relay.send(`channels/${plans.id}`, 'typing', typing)).rejects.toThrow()
      await anas.client.relay.send(`channels/${plans.id}`, 'typing', typing)
      expect(await bens.event((event) => event.event === 'typing')).toMatchObject({ channel: `channels/${plans.id}`, from: { user: ids.ana } })
      expect(await dans.event((event) => event.channel === `channels/${plans.id}`, 2_000)).toBeUndefined()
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
      expect(await anas.event((event) => event.event === 'typing')).toMatchObject({ channel, from: { user: ids.ben } })
      await expect(dans.client.relay.send(channel, 'typing', typing)).rejects.toThrow()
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

  it('is kept as the relay reports it: online, then away, read by the person alone', async () => {
    const anas = await followRelay(chat.url, people.ana)
    try {
      expect(await until(() => statusOf('ana', 'ana'), 'online')).toBe('online')
      anas.client.relay.presence('away')
      expect(await until(() => statusOf('ana', 'ana'), 'away')).toBe('away')
      expect(await statusOf('ben', 'ana')).toBe(404)
      expect(await statusOf('cara', 'ana')).toBe(404)
    } finally {
      anas.stop()
    }
  }, 40_000)
})
