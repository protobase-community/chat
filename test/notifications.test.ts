import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startChat, throwawayDatabase } from './chat-server'
import { ana, ben, cara, dan, makeOrganizations } from './organizations'

// Notifications of mentions, direct messages and replies as the running app sends them, against Postgres: a new message
// tells the people it mentions, `@channel` and `@here` reach, a direct message's other members, of a reply those who
// wrote in its thread, and those who asked for every message, in their bell, never its author, only those who may read
// it and as each reader's notification setting of the conversation lets them hear. Ana, Ben and Dan share Northwind; Dan is not in Ana and Ben's private channel; Cara is in Southwind.

type Headers = Record<string, string>
type Who = 'ana' | 'ben' | 'cara' | 'dan'
type Notification = { title: string; body: string | null; url: string | null }
let chat: Awaited<ReturnType<typeof startChat>>
let database: Awaited<ReturnType<typeof throwawayDatabase>>
let people: Record<Who, Headers>
let ids: Record<Who, string>
let general: { id: number }

const api = (path: string, headers: Headers, init: RequestInit = {}) =>
  fetch(`${chat.url}/api/v1${path}`, { ...init, headers: { ...headers, 'content-type': 'application/json' } })
const created = async (answer: Response) => {
  if (answer.status !== 201) throw new Error(`A create answered ${answer.status}: ${await answer.text()}`)
  return (await answer.json()) as { id: number }
}
const start = (who: Who, path: string, body: unknown) => api(path, people[who], { method: 'POST', body: JSON.stringify(body) }).then(created)
const say = (who: Who, place: Record<string, number>, body: string, mentions: string[] = []) => start(who, '/messages', { ...place, body, mentions })

/** `who`'s notifications, newest first, as the bell reads them. */
const inbox = async (who: Who) => {
  const answer = await fetch(`${chat.url}/api/notifications/history`, { headers: people[who] })
  expect(answer.status).toBe(200)
  return ((await answer.json()) as { items: Notification[] }).items
}
/** How long `arrived` waits for one notification. */
const arrival = 10_000
/** `who`'s notification of the message `body`, once it arrives, within `arrival`. */
const arrived = async (who: Who, body: string) => {
  const deadline = Date.now() + arrival
  while (Date.now() < deadline) {
    const found = (await inbox(who)).find((item) => item.body === body)
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error(`${who} got no notification of "${body}"`)
}
/** A test's time: it waits on up to three notifications in a row, each up to `arrival`, plus its requests. */
const waits = 3 * arrival + 10_000
/** Whether `who` was told of `body`, asked once a later message to them, `probe`, has reached them. */
const told = async (who: Who, body: string, probe: string) => {
  await arrived(who, probe)
  return (await inbox(who)).some((item) => item.body === body)
}

beforeAll(async () => {
  database = await throwawayDatabase()
  chat = await startChat(database.databaseUrl)
  const organizations = await makeOrganizations(database.databaseUrl, chat.url)
  people = { ana: await organizations.as(ana), ben: await organizations.as(ben), cara: await organizations.as(cara), dan: await organizations.as(dan) }
  ids = organizations.ids
  general = { id: organizations.general.northwind }
}, 180_000)

afterAll(async () => {
  await chat?.stop()
  await database?.drop()
})

describe('a mention', () => {
  it('tells both people a message mentions, naming its sender and channel, and not its author', async () => {
    const body = 'Standup moves to ten, @Ben Adeyemi @Dan Mwangi'
    await say('ana', { channel_id: general.id }, body, [ids.ben, ids.dan, ids.ana])
    for (const who of ['ben', 'dan'] as const) {
      expect(await arrived(who, body)).toMatchObject({ title: 'Ana Silva mentioned you in #general', url: `${chat.url}/channels/${general.id}` })
    }
    await say('ben', { channel_id: general.id }, 'Noted, @Ana Silva', [ids.ana])
    expect(await told('ana', body, 'Noted, @Ana Silva')).toBe(false)
  }, waits)

  it('opens the conversation for its recipient', async () => {
    const body = 'Have a look, @Ben Adeyemi'
    await say('ana', { channel_id: general.id }, body, [ids.ben])
    const { url } = await arrived('ben', body)
    const answer = await api(new URL(url!).pathname, people.ben)
    expect(answer.status).toBe(200)
    expect(await answer.json()).toMatchObject({ id: general.id, name: 'general' })
  }, waits)

  it('of someone outside a private channel tells no one', async () => {
    const plans = await start('ana', '/channels', { name: 'plans', kind: 'private', member_ids: [ids.ben] })
    const body = 'Should we ask @Dan Mwangi?'
    await say('ana', { channel_id: plans.id }, body, [ids.dan])
    await say('ana', { channel_id: general.id }, 'Ping, @Dan Mwangi', [ids.dan])
    expect(await told('dan', body, 'Ping, @Dan Mwangi')).toBe(false)
  }, waits)

  it('in a reply tells the person it mentions, naming the thread', async () => {
    const thread = await say('ben', { channel_id: general.id }, 'Who has the keys?')
    const body = 'I think @Dan Mwangi has them'
    await say('ana', { channel_id: general.id, thread_id: thread.id }, body, [ids.dan])
    expect(await arrived('dan', body)).toMatchObject({ title: 'Ana Silva mentioned you in a thread in #general', url: `${chat.url}/channels/${general.id}?thread=${thread.id}` })
  }, waits)

  it('of someone of another organization tells no one', async () => {
    await say('ana', { channel_id: general.id }, 'Hello, Cara', [ids.cara])
    // Messages are dispatched in order, so once a later one reached Ben, Cara's turn has passed.
    await say('ana', { channel_id: general.id }, 'Hello, @Ben Adeyemi', [ids.ben])
    await arrived('ben', 'Hello, @Ben Adeyemi')
    expect(await inbox('cara')).toEqual([])
  }, waits)
})

describe('a reply in a thread', () => {
  it('tells the people who wrote in it, opening the thread, and not those who only read the channel', async () => {
    const thread = await say('ben', { channel_id: general.id }, 'Release on Friday?')
    await say('dan', { channel_id: general.id, thread_id: thread.id }, 'Fine by me')
    const body = 'Friday it is'
    await say('ana', { channel_id: general.id, thread_id: thread.id }, body)
    for (const who of ['ben', 'dan'] as const) {
      expect(await arrived(who, body)).toMatchObject({ title: 'Ana Silva replied in a thread in #general', url: `${chat.url}/channels/${general.id}?thread=${thread.id}` })
    }
    expect(await told('ben', 'Fine by me', body)).toBe(true)
    await say('ben', { channel_id: general.id }, 'Thanks, @Ana Silva', [ids.ana])
    expect(await told('ana', 'Fine by me', 'Thanks, @Ana Silva')).toBe(false)
  }, waits)
})

describe('a direct message', () => {
  it('tells its other members only', async () => {
    const between = await start('ben', '/direct_messages', { member_ids: [ids.ana] })
    const body = 'Lunch at noon?'
    await say('ben', { direct_message_id: between.id }, body, [ids.dan])
    expect(await arrived('ana', body)).toMatchObject({ title: 'Ben Adeyemi sent you a direct message', url: `${chat.url}/direct_messages/${between.id}` })
    await say('ana', { direct_message_id: between.id }, 'Sure')
    expect(await told('ben', body, 'Sure')).toBe(false)
    await say('ana', { channel_id: general.id }, 'And you, @Dan Mwangi?', [ids.dan])
    expect(await told('dan', body, 'And you, @Dan Mwangi?')).toBe(false)
  }, waits)
})

describe('do not disturb', () => {
  it('keeps a mention in the history the bell lists', async () => {
    const quiet = await fetch(`${chat.url}/api/status`, {
      method: 'PUT',
      headers: { ...people.ana, 'content-type': 'application/json' },
      body: JSON.stringify({ availability: 'do_not_disturb', text: null, clearsAt: null }),
    })
    expect(quiet.status).toBe(200)
    const body = 'Are you around, @Ana Silva?'
    await say('ben', { channel_id: general.id }, body, [ids.ana])
    expect(await arrived('ana', body)).toMatchObject({ title: 'Ben Adeyemi mentioned you in #general' })
  }, waits)
})

describe('a notification setting', () => {
  /** A new public channel of Northwind, so a setting of it stays with the test. */
  const channel = (name: string) => start('ana', '/channels', { name, kind: 'public' })
  const set = (who: Who, place: Record<string, number>, setting: { level?: string; muted?: boolean }) => start(who, '/notification_settings', { ...place, ...setting })

  it('at all messages tells of a message that mentions nobody, and the others hear nothing of it', async () => {
    const news = await channel('news')
    await set('ben', { channel_id: news.id }, { level: 'all' })
    await say('ana', { channel_id: news.id }, 'Morning, all')
    expect(await arrived('ben', 'Morning, all')).toMatchObject({ title: 'Ana Silva wrote in #news', url: `${chat.url}/channels/${news.id}` })
    await say('ana', { channel_id: general.id }, 'And morning, @Dan Mwangi', [ids.dan])
    expect(await told('dan', 'Morning, all', 'And morning, @Dan Mwangi')).toBe(false)
  }, waits)

  it('muted tells of no mention there, and mentions elsewhere still arrive', async () => {
    const noisy = await channel('noisy')
    await set('dan', { channel_id: noisy.id }, { muted: true })
    await say('ana', { channel_id: noisy.id }, 'Look, @Dan Mwangi', [ids.dan])
    await say('ana', { channel_id: general.id }, 'Over here, @Dan Mwangi', [ids.dan])
    expect(await told('dan', 'Look, @Dan Mwangi', 'Over here, @Dan Mwangi')).toBe(false)
  }, waits)

  it('at nothing tells of no direct message', async () => {
    const between = await start('ben', '/direct_messages', { member_ids: [ids.dan] })
    await set('dan', { direct_message_id: between.id }, { level: 'nothing' })
    await say('ben', { direct_message_id: between.id }, 'Got a minute?')
    await say('ana', { channel_id: general.id }, 'Ping again, @Dan Mwangi', [ids.dan])
    expect(await told('dan', 'Got a minute?', 'Ping again, @Dan Mwangi')).toBe(false)
  }, waits)

  it('is the reader’s own: another person neither reads nor changes it', async () => {
    const own = await channel('own')
    const setting = await set('ben', { channel_id: own.id }, { level: 'all' })
    expect((await api(`/notification_settings/${setting.id}`, people.dan)).status).toBe(404)
    const change = await api(`/notification_settings/${setting.id}`, people.dan, { method: 'PATCH', body: JSON.stringify({ level: 'nothing' }) })
    expect(change.status).toBe(404)
  }, waits)
})

describe('a group mention', () => {
  it('@channel tells everyone who reads the channel, naming the group', async () => {
    const body = 'Release notes are out, @channel'
    await start('ana', '/messages', { channel_id: general.id, body, mentions: [], mentioned_groups: ['channel'] })
    for (const who of ['ben', 'dan'] as const) {
      expect(await arrived(who, body)).toMatchObject({ title: 'Ana Silva mentioned @channel in #general', url: `${chat.url}/channels/${general.id}` })
    }
    // Both were told by the one job, so Cara's turn, in another organization, has passed.
    expect(await inbox('cara')).toEqual([])
  }, waits)

  it('@here tells only those online', async () => {
    const sql = postgres(database.databaseUrl, { max: 1, onnotice: () => {} })
    await sql`insert into public.presences (user_id, status, since) values (${ids.ben}, 'online', now()), (${ids.dan}, 'offline', now())
      on conflict (user_id) do update set status = excluded.status, since = excluded.since`
    await sql.end()
    const body = 'Anyone around for a quick call? @here'
    await start('ana', '/messages', { channel_id: general.id, body, mentions: [], mentioned_groups: ['here'] })
    expect(await arrived('ben', body)).toMatchObject({ title: 'Ana Silva mentioned @here in #general' })
    await say('ana', { channel_id: general.id }, 'Never mind, @Dan Mwangi', [ids.dan])
    expect(await told('dan', body, 'Never mind, @Dan Mwangi')).toBe(false)
  }, waits)

  it('of an unknown group is refused', async () => {
    const answer = await api('/messages', people.ana, { method: 'POST', body: JSON.stringify({ channel_id: general.id, body: 'Hi @everyone', mentions: [], mentioned_groups: ['everyone'] }) })
    expect(answer.status).toBe(400)
  }, waits)
})
