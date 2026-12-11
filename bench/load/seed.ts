import { loadProjectAuth } from '@protobase/cli/auth'
import { addEveryUser, createOrganization, createUser } from '@protobase/server'
import { connect } from '../../db/connection'

// The load benchmark's workspace on an empty, migrated database: an owner, who stays offline, LOAD_MEMBERS members
// with the password LOAD_PASSWORD, and LOAD_CHANNELS public channels: #general, which the workspace starts with, and
// room-2 onwards. Accounts and memberships go through Protobase's own sign-in API; each account hashes its password,
// which is most of the seed's time, so several are made at once.

// The addresses the load generator signs in with: member-<n>@load.test, n from 1.
const workspace = { name: 'Load', slug: 'load' }
const ownerEmail = 'owner@load.test'
const memberEmail = (n: number) => `member-${n}@load.test`
const atOnce = 16

const setting = (name: string) => {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}
const count = (name: string) => {
  const value = Number(setting(name))
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a whole number above 0, not "${process.env[name]}"`)
  return value
}

const flag = (name: string) => {
  const value = setting(name)
  if (value !== 'true' && value !== 'false') throw new Error(`${name} must be true or false, not "${value}"`)
  return value === 'true'
}

const members = count('LOAD_MEMBERS')
const startUnread = flag('LOAD_UNREAD')
const channels = count('LOAD_CHANNELS')
const password = setting('LOAD_PASSWORD')

const auth = await loadProjectAuth(process.cwd())
// The store's first account is a superuser: the owner, so none of the members is one.
await createUser(auth, { email: ownerEmail, name: 'Owner', password })
for (let first = 1; first <= members; first += atOnce) {
  const numbers = Array.from({ length: Math.min(atOnce, members - first + 1) }, (_, i) => first + i)
  await Promise.all(numbers.map((n) => createUser(auth, { email: memberEmail(n), name: `Member ${n}`, password, role: 'participant' })))
}
const { organization } = await createOrganization(auth, { ...workspace, owner: ownerEmail })
// Every member joins, their participant role moving onto the membership.
await addEveryUser(auth, workspace.slug)

const sql = connect({ max: 1 })
const [owner] = await sql<{ id: string }[]>`select id from auth."user" where email = ${ownerEmail}`
await sql`
  insert into public.channels (organization_id, name, kind, author_id)
  select ${organization.id}, format('room-%s', n), 'public', ${owner!.id}
  from generate_series(2, ${channels}::int) n`
// Each channel starts with a message from the owner, its head. With LOAD_UNREAD true, no member has read it, as in a
// busy workspace whose members have not read its latest messages; with false, every member read up to it, as right
// after everyone read everything. A message writes its channel's head alike either way: unread is the head past what
// a member read, so no member's row is written to mark it.
await sql`
  insert into public.messages (organization_id, channel_id, author_id, body, mentions)
  select organization_id, id, ${owner!.id}, 'Welcome', '[]' from public.channels where organization_id = ${organization.id}`
if (!startUnread) {
  await sql`
    update public.unreads u set last_read_id = h.last_message_id
    from public.channel_heads h where h.channel_id = u.channel_id`
}
await sql.end()

console.log(`seeded ${workspace.slug}: ${members} members, ${channels} public channels`)
// The sign-in keeps a pool of its own open, so the script ends itself.
process.exit(0)
