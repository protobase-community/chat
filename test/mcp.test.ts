import postgres from 'postgres'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { startChat, throwawayDatabase } from './chat-server'
import { connectMcp, toolData, toolText } from './mcp-client'
import { ana, ben, dan, makeOrganizations } from './organizations'

type Message = {
  id: number
  thread_id: number | null
  author_id: string
  author_name: string
  body: string
  sent_at: string
  reader_id: string
  mentioned_people: { id: string; name: string }[]
}

let database: Awaited<ReturnType<typeof throwawayDatabase>>
let chat: Awaited<ReturnType<typeof startChat>>
let mcp: Awaited<ReturnType<typeof connectMcp>>
let ids: { ana: string; ben: string; dan: string }
let general: number
let starter: Message
let reply: Message
let inaccessible: { resource: string; field: string; key: number; message: Message }[]
const cutoff = '2020-01-01T00:00:00Z'
const messageFields = ['id', 'body', 'sent_at', 'author_name', 'thread_id']

const list = async <T>(resource: string, filter?: string, fields = ['id']) =>
  toolData<{ items: T[] }>(await mcp.call('list_records', { resource, filter, fields, order_by: resource === 'messages' ? 'sent_at asc, id asc' : undefined })).items

beforeAll(async () => {
  database = await throwawayDatabase()
  chat = await startChat(database.databaseUrl)
  const organizations = await makeOrganizations(database.databaseUrl, chat.url)
  ids = organizations.ids
  general = organizations.general.northwind
  const [anaHeaders, benHeaders] = [await organizations.as(ana), await organizations.as(ben)]
  const create = async <T>(resource: string, data: unknown, headers = anaHeaders) => {
    const response = await fetch(`${chat.url}/api/v1/${resource}`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(data),
    })
    if (response.status !== 201) throw new Error(`Creating ${resource} answered ${response.status}: ${await response.text()}`)
    return response.json() as Promise<T>
  }
  const old = await create<Message>('messages', { channel_id: general, body: 'Older notes' })
  const sql = postgres(database.databaseUrl)
  try {
    await sql`update public.messages set sent_at = '2019-12-31T23:59:59Z' where id = ${old.id}`
  } finally {
    await sql.end()
  }
  starter = await create<Message>('messages', { channel_id: general, body: '@Dan Mwangi can you check the notes?', mentions: [ids.dan] })
  reply = await create<Message>('messages', { channel_id: general, thread_id: starter.id, body: 'The notes are ready' }, benHeaders)
  const channel = await create<{ id: number }>('channels', { name: 'private-plans', kind: 'private', member_ids: [ids.ben] })
  const dm = await create<{ id: number }>('direct_messages', { member_ids: [ids.ben] })
  inaccessible = [
    { resource: 'channels', field: 'channel_id', key: channel.id, message: await create<Message>('messages', { channel_id: channel.id, body: 'Private plans', mentions: [ids.dan] }) },
    { resource: 'direct_messages', field: 'direct_message_id', key: dm.id, message: await create<Message>('messages', { direct_message_id: dm.id, body: 'Private note', mentions: [ids.dan] }) },
  ]
  mcp = await connectMcp(chat.url, await organizations.signInToOrganization(dan))
}, 180_000)

afterAll(async () => {
  await chat?.stop()
  await database?.drop()
})

it('reads recent channel messages oldest first with author names and follows a thread', async () => {
  const filter = `channel_id = ${general} AND sent_at >= "${cutoff}"`
  expect(await list<Message>('messages', filter, messageFields)).toMatchObject([
    { id: starter.id, body: starter.body, sent_at: starter.sent_at, thread_id: null, author_name: ana.name },
    { id: reply.id, body: reply.body, sent_at: reply.sent_at, thread_id: starter.id, author_name: ben.name },
  ])
  const parent = toolData<{ record: Message }>(await mcp.call('get_record', { resource: 'messages', key: starter.id, fields: messageFields }))
  expect(parent.record).toMatchObject({ body: starter.body, author_name: ana.name })
  expect(await list<Message>('messages', `thread_id = ${starter.id}`, messageFields)).toMatchObject([
    { id: reply.id, body: reply.body, sent_at: reply.sent_at, thread_id: starter.id, author_name: ben.name },
  ])
})

it('finds personal mentions by user ID and identifies the mentioned person by name', async () => {
  const { record } = toolData<{ record: Message }>(await mcp.call('get_record', {
    resource: 'messages', key: reply.id, fields: ['reader_id'],
  }))
  expect(record.reader_id).toBe(ids.dan)
  expect(await list<Message>('messages', `mentions:${JSON.stringify(record.reader_id)}`, ['id', 'mentioned_people'])).toMatchObject([
    { id: starter.id, mentioned_people: [{ id: ids.dan, name: dan.name }] },
  ])
})

it('keeps private channels, direct messages and their messages out of lists, lookups and filtered reads', async () => {
  for (const { resource, key, field, message } of inaccessible) {
    for (const [target, hiddenId, filter] of [[resource, key, `id = ${key}`], ['messages', message.id, `${field} = ${key}`]] as const) {
      expect((await list<{ id: number }>(target)).map(({ id }) => id)).not.toContain(hiddenId)
      expect(await list(target, filter)).toEqual([])
      const read = await mcp.call('get_record', { resource: target, key: hiddenId })
      expect(JSON.parse(toolText(read))).toMatchObject({ error: 'not-found' })
    }
  }
})

it('offers approved message and reaction writes and refuses a write to channels before asking', async () => {
  const { tools } = await mcp.request<{ tools: { name: string; description: string }[] }>('tools/list')
  expect(tools.map(({ name }) => name).sort()).toEqual([
    'batch_write', 'count_records', 'create_record', 'delete_record', 'describe_resource', 'get_action',
    'get_record', 'list_records', 'list_resources', 'page_text', 'run_action', 'update_record',
  ])
  expect(tools.find(({ name }) => name === 'create_record')?.description).toMatch(/messages.*reactions/)
  const readOnly = await mcp.call('create_record', { resource: 'channels', data: { name: 'from-mcp' } })
  expect(JSON.parse(toolText(readOnly))).toMatchObject({ error: 'forbidden' })
})

it('posts a reply as the participant only after approval and writes nothing when declined', async () => {
  const inThread = () => list<Message>('messages', `thread_id = ${starter.id}`, ['id', 'body', 'thread_id', 'author_id', 'author_name'])
  const before = await inThread()
  for (const approve of [false, true]) {
    const body = approve ? 'I checked the notes' : 'This reply was declined'
    const args = { resource: 'messages', data: { body, channel_id: general, thread_id: starter.id } }
    const pending = await mcp.call('create_record', args)
    expect(pending.resultType).toBe('input_required')
    expect(pending.requestState).toBeTruthy()
    const requests = Object.entries(pending.inputRequests ?? {})
    expect(requests).toHaveLength(1)
    const [key, request] = requests[0]!
    expect(request.method).toBe('elicitation/create')
    expect(request.params.message).toContain(body)
    expect(await inThread()).toEqual(before)

    const result = await mcp.call('create_record', args, {
      requestState: pending.requestState,
      inputResponses: { [key]: approve ? { action: 'accept', content: { approve: true } } : { action: 'decline' } },
    })
    if (approve) {
      const created = toolData<{ key: number }>(result)
      expect(await inThread()).toMatchObject([
        ...before,
        { id: created.key, body, thread_id: starter.id, author_id: ids.dan, author_name: dan.name },
      ])
    } else {
      expect(result.resultType).not.toBe('input_required')
      expect(await inThread()).toEqual(before)
    }
  }
})
