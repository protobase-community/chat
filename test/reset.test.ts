import { loadProjectAuth } from '@protobase/cli/auth'
import { addMember, createOrganization, createUser, organizationByKey, removeMember, setMemberRoles, type AdminAuth } from '@protobase/server'
import postgres from 'postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { seedDemoOrganization } from '../seed/demo-organization'
import { joinDeveloper } from '../seed/developer-member'
import { resetDemoOrganization } from '../seed/reset-demo-organization'
import { root, throwawayDatabase } from './chat-server'

// The demo reset against Postgres: what a visitor wrote in the demo organization goes, the seed's conversation comes back
// as it was, and another organization keeps everything.

let database: Awaited<ReturnType<typeof throwawayDatabase>>
let sql: postgres.Sql
let auth: AdminAuth
const today = new Date('2026-10-28T12:00:00Z')

beforeAll(async () => {
  database = await throwawayDatabase()
  process.env.DATABASE_URL = database.databaseUrl
  sql = postgres(database.databaseUrl, { max: 1, onnotice: () => {} })
  auth = await loadProjectAuth(root)
  await createUser(auth, { email: 'dev@example.com', role: 'admin' })
  await createUser(auth, { email: 'maya@example.com', name: 'Maya' })
  await createOrganization(auth, { name: 'Old demo name', slug: 'demo', owner: 'maya@example.com' })
  await seedDemoOrganization(auth, sql, today)
  await joinDeveloper(auth)
}, 120_000)

afterAll(async () => {
  await sql?.end()
  await database?.drop()
})

const organizationId = async (slug: string) => {
  const [row] = await sql<{ id: string }[]>`select id from auth.organization where slug = ${slug}`
  return row!.id
}

const userId = async (email: string) => {
  const [row] = await sql<{ id: string }[]>`select id from auth."user" where email = ${email}`
  return row!.id
}

/** The demo organization's conversations as the chat shows them, without the ids a reset renumbers. */
const demoState = async () => {
  const organization = await organizationId('demo')
  const channels = await sql`
    select name, topic, kind, member_ids, is_default, author_id from public.channels where organization_id = ${organization} order by name`
  const directMessages = await sql`
    select member_ids, author_id from public.direct_messages where organization_id = ${organization} order by member_key`
  const messages = await sql`
    select coalesce(c.name, 'direct message') as place, m.author_id, m.body, m.mentions, m.sent_at, m.edited_at,
      thread.body as thread, m.reply_count, m.last_reply_at
    from public.messages m
      left join public.channels c on c.id = m.channel_id
      left join public.messages thread on thread.id = m.thread_id
    where m.organization_id = ${organization} order by m.sent_at, m.body`
  const members = await sql`
    select u.email, m.role, m.app_roles from auth.member m join auth."user" u on u.id = m.user_id
    where m.organization_id = ${organization} order by u.email`
  const [others] = await sql`
    select (select count(*)::int from public.reactions where organization_id = ${organization}) as reactions,
      (select count(*)::int from public.read_positions where organization_id = ${organization}) as read_positions,
      (select count(*)::int from public.notification_settings where organization_id = ${organization}) as notification_settings,
      (select count(*)::int from public.attachments where organization_id = ${organization}) as attachments`
  return { channels, directMessages, messages, members, others }
}

/** Every chat row of another organization, ids included. */
const organizationRows = async (organization: string) => ({
  channels: await sql`select * from public.channels where organization_id = ${organization} order by id`,
  messages: await sql`select * from public.messages where organization_id = ${organization} order by id`,
  reactions: await sql`select * from public.reactions where organization_id = ${organization} order by id`,
  readPositions: await sql`select * from public.read_positions where organization_id = ${organization} order by id`,
})

describe('the demo reset', () => {
  let seeded: Omit<Awaited<ReturnType<typeof demoState>>, 'members'> & { members: unknown[] }
  let southwind: string
  let southwindRows: Awaited<ReturnType<typeof organizationRows>>
  const taken: string[][] = []
  const reset = () => resetDemoOrganization(auth, sql, today, async (files) => void taken.push(files))
  let demo: string

  beforeAll(async () => {
    // The seed's own state, which the local seed's developer is no part of.
    const state = await demoState()
    seeded = { ...state, members: state.members.filter((member) => member.email !== 'dev@example.com') }

    // Another organization, with its #general, a message, a reaction and a read position of its own.
    await createUser(auth, { email: 'cara@example.com', name: 'Cara Lindqvist', password: 'a-long-password-1' })
    await createOrganization(auth, { name: 'Southwind', slug: 'southwind', owner: 'cara@example.com' })
    southwind = await organizationId('southwind')
    const cara = await userId('cara@example.com')
    await sql.begin(async (tx) => {
      await tx`set local changes.capture = 'off'`
      const [channel] = await tx<{ id: number }[]>`
        update public.channels set topic = 'Ours' where organization_id = ${southwind} and name = 'general' returning id`
      const [message] = await tx<{ id: number }[]>`
        insert into public.messages (organization_id, channel_id, author_id, body, mentions) values (${southwind}, ${channel!.id}, ${cara}, 'Hello Southwind', '[]') returning id`
      await tx`insert into public.reactions (organization_id, message_id, user_id, emoji) values (${southwind}, ${message!.id}, ${cara}, 'heart')`
      await tx`
        insert into public.read_positions (organization_id, user_id, channel_id, last_read_id) values (${southwind}, ${cara}, ${channel!.id}, ${message!.id})`
    })
    southwindRows = await organizationRows(southwind)

    // A visitor signed in as Maya: a channel and a message of their own, a file, a reply, a reaction, an edit, a read
    // position and a notification setting in the demo organization.
    demo = await organizationId('demo')
    const maya = await userId('maya@example.com')
    await sql.begin(async (tx) => {
      await tx`set local changes.capture = 'off'`
      const [channel] = await tx<{ id: number }[]>`
        insert into public.channels (organization_id, name, topic, author_id) values (${demo}, 'visitors', 'Hi', ${maya}) returning id`
      const [message] = await tx<{ id: number }[]>`
        insert into public.messages (organization_id, channel_id, author_id, body, mentions) values (${demo}, ${channel!.id}, ${maya}, 'A visitor was here', '[]') returning id`
      await tx`
        insert into public.attachments (organization_id, message_id, author_id, file)
        values (${demo}, ${message!.id}, ${maya}, 'private:demo/visitor.png?name=visitor.png&size=3')`
      const [general] = await tx<{ id: number }[]>`select id from public.channels where organization_id = ${demo} and name = 'general'`
      const [first] = await tx<{ id: number }[]>`
        select id from public.messages where channel_id = ${general!.id} and thread_id is null order by id limit 1`
      await tx`
        insert into public.messages (organization_id, channel_id, thread_id, author_id, body, mentions) values (${demo}, ${general!.id}, ${first!.id}, ${maya}, 'A visitor’s reply', '[]')`
      await tx`insert into public.reactions (organization_id, message_id, user_id, emoji) values (${demo}, ${first!.id}, ${maya}, 'party')`
      await tx`update public.messages set body = 'Edited by a visitor' where id = ${first!.id}`
      await tx`update public.channels set topic = 'Renamed by a visitor' where id = ${general!.id}`
      await tx`
        insert into public.read_positions (organization_id, user_id, channel_id, last_read_id) values (${demo}, ${maya}, ${channel!.id}, ${message!.id})`
      await tx`
        insert into public.notification_settings (organization_id, user_id, channel_id, level, muted) values (${demo}, ${maya}, ${general!.id}, 'all', true)`
    })
    // A visitor invited someone, made Sam the owner and removed Maya, so Sam is the only owner; the developer's own
    // account joined as the local seed adds it.
    await createUser(auth, { email: 'guest@example.com', name: 'A visitor’s guest', password: 'a-long-password-2' })
    await addMember(auth, { organization: 'demo', email: 'guest@example.com', appRoles: ['participant'] })
    await setMemberRoles(auth, { organization: 'demo', email: 'sam@example.com', role: 'owner' })
    await removeMember(auth, { organization: 'demo', email: 'maya@example.com' })
    expect(await demoState()).not.toEqual(seeded)
  }, 60_000)

  it('takes a visitor’s message, channel, reaction, file, read position and notification setting, and puts the seed’s conversation back', async () => {
    expect(await organizationByKey(auth, 'demo')).toMatchObject({ name: 'Old demo name' })
    expect(await reset()).toEqual([])
    expect(await organizationByKey(auth, 'demo')).toMatchObject({ id: demo, name: 'Demo', slug: 'demo' })
    expect(await demoState()).toEqual(seeded)
    expect(seeded.others).toEqual({ reactions: 0, read_positions: 0, notification_settings: 0, attachments: 0 })
  })

  it('leaves only the seed’s people in the organization, with the seed’s roles', async () => {
    expect((await demoState()).members).toEqual([
      { email: 'lena@example.com', role: 'member', app_roles: ['participant'] },
      { email: 'maya@example.com', role: 'owner', app_roles: ['participant', 'moderator'] },
      { email: 'sam@example.com', role: 'member', app_roles: ['participant'] },
    ])
  })

  it('hands over the visitor’s file for deletion', () => {
    expect(taken).toEqual([['private:demo/visitor.png?name=visitor.png&size=3']])
  })

  it('leaves the same state when it runs again', async () => {
    await reset()
    expect(await demoState()).toEqual(seeded)
    expect(taken.at(-1)).toEqual([])
  })

  it('leaves another organization as it was', async () => {
    expect(await organizationRows(southwind)).toEqual(southwindRows)
  })
})
