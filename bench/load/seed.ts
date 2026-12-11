import { loadProjectAuth } from '@protobase/cli/auth'
import { addMember, createOrganization, createUser } from '@protobase/server'
import { connect } from '../../db/connection'

// The load benchmark's workspace on an empty, migrated database: an owner, who stays offline, LOAD_MEMBERS members
// with the password LOAD_PASSWORD, and LOAD_CHANNELS public channels: #general, which the workspace starts with, and
// room-2 onwards. The first member is made as the sign-in makes anyone; the others copy its rows with their own id,
// address and name, in one statement per table, since hashing ten thousand passwords one by one takes long.

// The addresses the load generator signs in with: member-<n>@load.test, n from 1.
const workspace = { name: 'Load', slug: 'load' }
const ownerEmail = 'owner@load.test'
const memberEmail = (n: number) => `member-${n}@load.test`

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
const template = await createUser(auth, { email: memberEmail(1), name: 'Member 1', password })
const { organization } = await createOrganization(auth, { ...workspace, owner: ownerEmail })
await addMember(auth, { organization: workspace.slug, email: memberEmail(1), appRoles: ['participant'] })

const sql = connect({ max: 1 })
await sql.begin(async (tx) => {
  // Each copy of a row is the template's with the fields the object names replaced; `n` is the member's number.
  await tx`
    insert into auth."user"
    select (jsonb_populate_record(null::auth."user", to_jsonb(u) || jsonb_build_object(
      'id', ${template.id} || '-' || n, 'email', format('member-%s@load.test', n), 'name', format('Member %s', n)))).*
    from auth."user" u, generate_series(2, ${members}::int) n
    where u.id = ${template.id}`
  await tx`
    insert into auth.account
    select (jsonb_populate_record(null::auth.account, to_jsonb(a) || jsonb_build_object(
      'id', a.id || '-' || n, 'user_id', ${template.id} || '-' || n, 'account_id', ${template.id} || '-' || n))).*
    from auth.account a, generate_series(2, ${members}::int) n
    where a.user_id = ${template.id} and a.provider_id = 'credential'`
  await tx`
    insert into auth.member
    select (jsonb_populate_record(null::auth.member, to_jsonb(m) || jsonb_build_object(
      'id', m.id || '-' || n, 'user_id', ${template.id} || '-' || n))).*
    from auth.member m, generate_series(2, ${members}::int) n
    where m.user_id = ${template.id}`
  await tx`
    insert into public.channels (organization_id, name, kind, author_id)
    select ${organization.id}, format('room-%s', n), 'public', ${template.id}
    from generate_series(2, ${channels}::int) n`
})
await sql.end()

console.log(`seeded ${workspace.slug}: ${members} members, ${channels} public channels`)
// The sign-in keeps a pool of its own open, so the script ends itself.
process.exit(0)
