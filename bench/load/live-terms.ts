import { readFileSync } from 'node:fs'
import path from 'node:path'
import { compactDecrypt } from 'jose'

// bun bench/load/live-terms.ts <run folder>: what each live query of a run subscribed to, from the live tokens the load
// generator kept (live_tokens.csv) opened with the run's live token key (changes/live.key): its resource, its
// conditions, how often it hears and its fields, or no token for a read that gave none. The changes service looks each up by the equality or IN among the
// conditions joined by AND at their top that the fewest live queries require.
const run = process.argv[2]
if (!run) throw new Error('usage: bun bench/load/live-terms.ts <run folder>')
const key = Buffer.from(readFileSync(path.join(run, 'changes/live.key'), 'utf8').trim(), 'base64url')
const [, ...rows] = readFileSync(path.join(run, 'live_tokens.csv'), 'utf8').trim().split('\n')
for (const row of rows) {
  const [client, topic, token] = row.split(',')
  // A read that gave no token, such as one whose access reads more than the row
  if (!token) {
    console.log(JSON.stringify({ client: Number(client), topic, token: null }))
    continue
  }
  const { plaintext } = await compactDecrypt(token!, key)
  const claims = JSON.parse(new TextDecoder().decode(plaintext)) as { subs: unknown[]; fields: string[] }
  console.log(JSON.stringify({ client: Number(client), topic, subs: claims.subs, fields: claims.fields }))
}
