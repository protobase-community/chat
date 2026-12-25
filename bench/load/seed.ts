import { loadProjectAuth } from '@protobase/cli/auth'
import { addEveryUser, createOrganization, createUser } from '@protobase/server'
import { connect } from '../../db/connection'

// The load benchmark's organization on an empty, migrated database: an owner, who stays offline, LOAD_MEMBERS members
// with the password LOAD_PASSWORD, and LOAD_CHANNELS public channels: #general, which the organization starts with, and
// room-2 onwards. Accounts and memberships go through Protobase's own sign-in API; each account hashes its password,
// which is most of the seed's time, so several are made at once.

// The addresses the load generator signs in with: member-<n>@load.test, n from 1.
const loadOrganization = { name: 'Load', slug: 'load' }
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

const members = count('LOAD_MEMBERS')
const channels = count('LOAD_CHANNELS')
const password = setting('LOAD_PASSWORD')

const auth = await loadProjectAuth(process.cwd())
// The store's first account is a superuser: the owner, so none of the members is one.
await createUser(auth, { email: ownerEmail, name: 'Owner', password })
for (let first = 1; first <= members; first += atOnce) {
  const numbers = Array.from({ length: Math.min(atOnce, members - first + 1) }, (_, i) => first + i)
  await Promise.all(numbers.map((n) => createUser(auth, { email: memberEmail(n), name: `Member ${n}`, password, role: 'participant' })))
}
const { organization } = await createOrganization(auth, { ...loadOrganization, owner: ownerEmail })
// Every member joins, their participant role moving onto the membership.
await addEveryUser(auth, organization.slug)

const sql = connect({ max: 1 })
const [owner] = await sql<{ id: string }[]>`select id from auth."user" where email = ${ownerEmail}`
await sql`
  insert into public.channels (organization_id, name, kind, author_id)
  select ${organization.id}, format('room-%s', n), 'public', ${owner!.id}
  from generate_series(2, ${channels}::int) n`
await sql.end()

console.log(`seeded ${organization.slug}: ${members} members, ${channels} public channels`)
// The sign-in keeps a pool of its own open, so the script ends itself.
process.exit(0)
