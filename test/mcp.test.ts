import postgres from 'postgres'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { startChat, throwawayDatabase } from './chat-server'
import { connectMcp, toolData, toolText } from './mcp-client'
import { ana, ben, cara, dan, makeOrganizations } from './organizations'

type Message = {
  id: number
  thread_id: number | null
  author_id: string
  body: string
  sent_at: string
  reader_id: string
  mentions: string[]
}
type Person = { user_id: string; name: string }

let database: Awaited<ReturnType<typeof throwawayDatabase>>
let chat: Awaited<ReturnType<typeof startChat>>
let mcp: Awaited<ReturnType<typeof connectMcp>>
let ids: { ana: string; ben: string; cara: string; dan: string }
let general: number
let starter: Message
let reply: Message
let otherOrganization: { channel: number; message: Message }
let inaccessible: { resource: string; field: string; key: number; message: Message }[]
const cutoff = '2020-01-01T00:00:00Z'
const messageFields = ['id', 'body', 'sent_at', 'author_id', 'thread_id']

const list = async <T>(resource: string, filter?: string, fields = ['id']) =>
  toolData<{ items: T[] }>(await mcp.call('list_records', { resource, filter, fields, order_by: resource === 'messages' ? 'sent_at asc, id asc' : undefined })).items

const namesOf = (userIds: string[]) =>
  list<Person>('chat_people', `in(user_id, ${userIds.map((id) => JSON.stringify(id)).join(', ')})`, ['user_id', 'name'])

const approvalForm = (pending: Awaited<ReturnType<typeof mcp.call>>) => {
  expect(pending.resultType).toBe('input_required')
  expect(pending.requestState).toBeTruthy()
  const requests = Object.entries(pending.inputRequests ?? {})
  expect(requests).toHaveLength(1)
  const [key, request] = requests[0]!
  expect(request.method).toBe('elicitation/create')
  return {
    prompt: request.params.message,
    answer: (approve: boolean) => ({
      requestState: pending.requestState,
      inputResponses: { [key]: approve ? { action: 'accept', content: { approve: true } } : { action: 'decline' } },
    }),
  }
}

beforeAll(async () => {
  database = await throwawayDatabase()
  chat = await startChat(database.databaseUrl)
  const organizations = await makeOrganizations(database.databaseUrl, chat.url)
  ids = organizations.ids
  general = organizations.general.northwind
  const [anaHeaders, benHeaders, caraHeaders] = [await organizations.as(ana), await organizations.as(ben), await organizations.as(cara)]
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
  const southwind = organizations.general.southwind
  otherOrganization = {
    channel: southwind,
    message: await create<Message>('messages', { channel_id: southwind, body: 'Southwind notes' }, caraHeaders),
  }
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
  const messages = await list<Message>('messages', filter, messageFields)
  expect(messages).toMatchObject([
    { id: starter.id, body: starter.body, sent_at: starter.sent_at, thread_id: null, author_id: ids.ana },
    { id: reply.id, body: reply.body, sent_at: reply.sent_at, thread_id: starter.id, author_id: ids.ben },
  ])
  const names = new Map((await namesOf(messages.map(({ author_id }) => author_id))).map(({ user_id, name }) => [user_id, name]))
  expect(messages.map(({ author_id }) => names.get(author_id))).toEqual([ana.name, ben.name])
  const parent = toolData<{ record: Message }>(await mcp.call('get_record', { resource: 'messages', key: starter.id, fields: messageFields }))
  expect(parent.record).toMatchObject({ body: starter.body, author_id: ids.ana })
  expect(await list<Message>('messages', `thread_id = ${starter.id}`, messageFields)).toMatchObject([
    { id: reply.id, body: reply.body, sent_at: reply.sent_at, thread_id: starter.id, author_id: ids.ben },
  ])
})

it('finds personal mentions by user ID and identifies the mentioned person by name', async () => {
  const { record } = toolData<{ record: Message }>(await mcp.call('get_record', {
    resource: 'messages', key: reply.id, fields: ['reader_id'],
  }))
  expect(record.reader_id).toBe(ids.dan)
  const mentions = await list<Message>('messages', `mentions:${JSON.stringify(record.reader_id)}`, ['id', 'mentions'])
  expect(mentions).toMatchObject([
    { id: starter.id, mentions: [ids.dan] },
  ])
  expect(await namesOf(mentions.flatMap(({ mentions }) => mentions))).toMatchObject([{ user_id: ids.dan, name: dan.name }])
})

it('keeps another organization’s messages and names out of MCP reads', async () => {
  expect(await list('messages', `channel_id = ${otherOrganization.channel}`)).toEqual([])
  const hidden = await mcp.call('get_record', { resource: 'messages', key: otherOrganization.message.id })
  expect(JSON.parse(toolText(hidden))).toMatchObject({ error: 'not-found' })
  expect(await namesOf([ids.ana, ids.cara])).toMatchObject([{ user_id: ids.ana, name: ana.name }])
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
  const operations = Array.from({ length: 51 }, () => ({ op: 'create', resource: 'messages', data: { body: 'Too many', channel_id: general } }))
  const oversized = await mcp.call('batch_write', { operations })
  expect(JSON.parse(toolText(oversized))).toMatchObject({ error: 'invalid-argument' })
})

it('posts a reply as the participant only after approval and writes nothing when declined', async () => {
  const inThread = () => list<Message>('messages', `thread_id = ${starter.id}`, ['id', 'body', 'thread_id', 'author_id'])
  const before = await inThread()
  for (const approve of [false, true]) {
    const body = approve ? 'I checked the notes' : 'This reply was declined'
    const args = { resource: 'messages', data: { body, channel_id: general, thread_id: starter.id } }
    const form = approvalForm(await mcp.call('create_record', args))
    expect(form.prompt).toContain(body)
    expect(await inThread()).toEqual(before)

    if (approve) {
      const changed = await mcp.call('create_record', { ...args, data: { ...args.data, body: 'Changed after approval' } }, form.answer(true))
      expect(changed.resultType).toBe('input_required')
      expect(await inThread()).toEqual(before)
      const fresh = approvalForm(await mcp.call('create_record', args))
      const result = await mcp.call('create_record', args, fresh.answer(true))
      const created = toolData<{ key: number }>(result)
      expect(await inThread()).toMatchObject([
        ...before,
        { id: created.key, body, thread_id: starter.id, author_id: ids.dan },
      ])
    } else {
      const result = await mcp.call('create_record', args, form.answer(false))
      expect(toolText(result)).toContain('nothing was written')
      expect(await inThread()).toEqual(before)
    }
  }
})

it('refuses writes under another author’s ID and edits to someone else’s message', async () => {
  const create = { resource: 'messages', data: { channel_id: general, body: 'Forged authorship', author_id: ids.ana } }
  const edit = { resource: 'messages', key: starter.id, data: { body: 'Forged edit' } }
  for (const [tool, args] of [['create_record', create], ['update_record', edit]] as const) {
    const form = approvalForm(await mcp.call(tool, args))
    const refused = await mcp.call(tool, args, form.answer(true))
    expect(JSON.parse(toolText(refused))).toHaveProperty('error')
  }
  expect(await list('messages', 'search("Forged")')).toEqual([])
  const parent = toolData<{ record: Message }>(await mcp.call('get_record', { resource: 'messages', key: starter.id, fields: ['body'] }))
  expect(parent.record.body).toBe(starter.body)
})

it('adds and removes the participant’s reaction after approval', async () => {
  const filter = `message_id = ${starter.id}`
  const create = { resource: 'reactions', data: { message_id: starter.id, emoji: 'thumbs_up' } }
  const add = approvalForm(await mcp.call('create_record', create))
  expect(await list('reactions', filter)).toEqual([])
  const { key } = toolData<{ key: number }>(await mcp.call('create_record', create, add.answer(true)))
  expect(await list('reactions', filter, ['id', 'user_id', 'emoji'])).toMatchObject([{ id: key, user_id: ids.dan, emoji: 'thumbs_up' }])

  const remove = { resource: 'reactions', key }
  const discard = approvalForm(await mcp.call('delete_record', remove))
  expect(await list('reactions', filter)).toMatchObject([{ id: key }])
  await mcp.call('delete_record', remove, discard.answer(true))
  expect(await list('reactions', filter)).toEqual([])
})
