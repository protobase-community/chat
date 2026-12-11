import type { JobPayload, JobRun } from '@protobase/server'
import { sql } from 'kysely'
import type config from '../protobase.config'

// Marks unread every member's row of a new message's channel they had read (db/migrations/042_unreads.sql), which can
// be a row for everyone in the workspace, so it runs after the message commits rather than in its request. Running it
// again changes nothing more.
export default (async ({ message_id }, { db }) => {
  await sql`select public.mark_channel_unread(${message_id})`.execute(db)
}) satisfies JobRun<JobPayload<typeof config, 'unreads-mark'>>
