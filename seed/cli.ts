import { loadProjectAuth } from '@protobase/cli/auth'
import { connect } from '../db/connection'
import { seedDemoOrganization } from './demo-organization'
import { joinDeveloper } from './developer-member'

// `bun run seed`: the demo organization, with #general, #random, the private #launch, a direct message, three people and
// their conversation, and your own account joins it as its admin and moderator.

const auth = await loadProjectAuth(process.cwd())
const sql = connect({ max: 1 })
const created = await seedDemoOrganization(auth, sql, new Date())
await joinDeveloper(auth)
await sql.end()

console.log('seeded the demo organization')
for (const person of created) console.log(`  ${person.email}  password: ${person.password}`)
// The sign-in keeps a pool of its own open, so the script ends itself.
process.exit(0)
