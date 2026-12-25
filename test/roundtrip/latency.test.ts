import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { throwawayDatabase } from '../chat-server'
import { followRelay } from '../relay'
import { ana, ben, makeOrganizations } from '../organizations'
import { serveChat } from './serve'

// How long a message takes from Ana's post to Ben's socket on the relay, as the app runs in production: the built app
// behind the edge, the relay's release and Postgres. Ana and Ben each hold one socket, as a page does; each path is
// measured `rounds` times, one message after the other, and fails only when a message does not arrive within `limit`.

const rounds = 50
const limit = 5_000

type Headers = Record<string, string>
let chat: Awaited<ReturnType<typeof serveChat>>
let database: Awaited<ReturnType<typeof throwawayDatabase>>
let people: { ana: Headers; ben: Headers }
let benId: string
let general: number
let anas: Awaited<ReturnType<typeof followRelay>>
let bens: Awaited<ReturnType<typeof followRelay>>
let stopTiming: () => void
/** When each message's create notice reached Ben's socket, by its key and channel. */
const arrivals = new Map<string, { at: number; channel: string }>()

const post = async (path: string, body: unknown) => {
  const answer = await fetch(`${chat.url}/api/v1${path}`, {
    method: 'POST',
    headers: { ...people.ana, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (answer.status !== 201) throw new Error(`POST ${path} answered ${answer.status}: ${await answer.text()}`)
  return (await answer.json()) as { id: number }
}

/** The arrival of the message `key` by `deadline`, which counts from its post, so a slow post counts too. */
const arrival = async (key: string, deadline: number) => {
  for (;;) {
    const found = arrivals.get(key)
    if (found) return found
    if (performance.now() >= deadline) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

/** Milliseconds from Ana's post of each message in `place` until it reached Ben's socket on `channel`. */
const measure = async (place: Record<string, number>, channel: string) => {
  const times: number[] = []
  for (let round = 0; round < rounds; round++) {
    const sent = performance.now()
    const { id } = await post('/messages', { ...place, body: `Round ${round}`, mentions: [] })
    const heard = await arrival(String(id), sent + limit)
    expect(heard, `message ${id} did not reach Ben's socket within ${limit} ms`).toBeDefined()
    expect(heard!.channel).toBe(channel)
    expect(heard!.at - sent, `message ${id} took more than ${limit} ms`).toBeLessThanOrEqual(limit)
    times.push(heard!.at - sent)
  }
  return times
}

const summary = (name: string, times: number[]) => {
  const sorted = [...times].sort((a, b) => a - b)
  const at = (share: number) => sorted[Math.ceil(share * sorted.length) - 1]!.toFixed(1)
  return `${name}: ${sorted.length} messages, min ${sorted[0]!.toFixed(1)} ms, median ${at(0.5)} ms, p95 ${at(0.95)} ms, max ${sorted.at(-1)!.toFixed(1)} ms`
}

beforeAll(async () => {
  database = await throwawayDatabase()
  chat = await serveChat(database.databaseUrl)
  const organizations = await makeOrganizations(database.databaseUrl, chat.url)
  people = { ana: await organizations.as(ana), ben: await organizations.as(ben) }
  benId = organizations.ids.ben
  general = organizations.general.northwind
  anas = await followRelay(chat.url, people.ana)
  bens = await followRelay(chat.url, people.ben)
  stopTiming = bens.client.relay.follow({
    onNotice: (notice) => {
      if (notice.resource === 'messages' && notice.kind === 'create') arrivals.set(notice.key, { at: performance.now(), channel: notice.channel })
    },
  })
}, 180_000)

afterAll(async () => {
  stopTiming?.()
  anas?.stop()
  bens?.stop()
  await chat?.stop()
  await database?.drop()
})

describe('a message from one socket to another', () => {
  it('in a channel both are members of', async () => {
    const channel = `channels/${general}`
    expect(await anas.member(channel)).toBe(true)
    expect(await bens.member(channel)).toBe(true)
    process.stdout.write(`${summary('Channel message', await measure({ channel_id: general }, channel))}\n`)
  }, 300_000)

  it('in a direct message', async () => {
    const conversation = await post('/direct_messages', { member_ids: [benId] })
    const channel = `direct_messages/${conversation.id}`
    expect(await anas.member(channel)).toBe(true)
    expect(await bens.member(channel)).toBe(true)
    process.stdout.write(`${summary('Direct message', await measure({ direct_message_id: conversation.id }, channel))}\n`)
  }, 300_000)
})
