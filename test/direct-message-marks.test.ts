import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startChat, throwawayDatabase } from './chat-server'
import { followRelay } from './relay'
import { ana, ben, dan, makeOrganizations } from './organizations'

// The direct messages' sidebar marks, as the running app works them out for the reader, against Postgres: a one-to-one
// conversation names its other person, and a group says its other people's presence and status. Ana, Ben and Dan
// share Northwind.

type Who = 'ana' | 'ben' | 'dan'
type Conversation = { id: number; other_member?: string | null; others_label?: string | null }
let chat: Awaited<ReturnType<typeof startChat>>
let database: Awaited<ReturnType<typeof throwawayDatabase>>
let people: Record<Who, Record<string, string>>
let ids: Record<string, string>

const call = (path: string, who: Who, init: RequestInit = {}) =>
  fetch(`${chat.url}/api${path}`, { ...init, headers: { ...people[who], 'content-type': 'application/json' } })
const started = async (who: Who, memberIds: string[]) => {
  const answer = await call('/v1/direct_messages', who, { method: 'POST', body: JSON.stringify({ member_ids: memberIds }) })
  if (answer.status !== 201) throw new Error(`A create answered ${answer.status}: ${await answer.text()}`)
  return ((await answer.json()) as { id: number }).id
}
const marksOf = async (who: Who) => {
  const answer = await call('/v1/direct_messages?fields=id,other_member,others_label', who)
  expect(answer.status).toBe(200)
  return new Map(((await answer.json()) as { items: Conversation[] }).items.map((item) => [item.id, item]))
}
const ownPresence = async (who: Who) => {
  const answer = await call(`/v1/presences/${ids[who]}`, who)
  return answer.status === 200 ? ((await answer.json()) as { status: string }).status : answer.status
}

beforeAll(async () => {
  database = await throwawayDatabase()
  chat = await startChat(database.databaseUrl)
  const organizations = await makeOrganizations(database.databaseUrl, chat.url)
  people = { ana: await organizations.as(ana), ben: await organizations.as(ben), dan: await organizations.as(dan) }
  ids = organizations.ids
}, 180_000)

afterAll(async () => {
  await chat?.stop()
  await database?.drop()
})

describe('the direct messages’ marks', () => {
  it('name a one-to-one conversation’s other person, and say a group’s people with their presence and status', async () => {
    const pair = await started('ana', [ids.ben!])
    const group = await started('ana', [ids.ben!, ids.dan!])
    const lunch = await call('/status', 'ben', { method: 'PUT', body: JSON.stringify({ availability: 'busy', text: 'Having lunch', clearsAt: null }) })
    expect(lunch.status).toBe(200)
    const dans = await followRelay(chat.url, people.dan)
    try {
      const deadline = Date.now() + 15_000
      while ((await ownPresence('dan')) !== 'online' && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 200))

      const anas = await marksOf('ana')
      expect(anas.get(pair)).toMatchObject({ other_member: ids.ben })
      expect(anas.get(pair)?.others_label ?? undefined).toBeUndefined()
      expect(anas.get(group)?.other_member ?? undefined).toBeUndefined()
      expect(anas.get(group)?.others_label).toBe('Ben Adeyemi: Busy, Having lunch; Dan Mwangi: Online')

      // Each reader is told of the others: Ben's pair names Ana, and his group names Ana and Dan but not himself.
      const bens = await marksOf('ben')
      expect(bens.get(pair)).toMatchObject({ other_member: ids.ana })
      expect(bens.get(group)?.others_label).toBe('Dan Mwangi: Online')
    } finally {
      dans.stop()
    }
  }, 40_000)
})
