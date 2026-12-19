import { describe, expect, it } from 'vitest'
import { otherMember, othersLabel } from './others'

const maya = 'maya'
const caller = { id: maya, roles: ['participant'] }
const oneToOne = { id: 1, member_ids: [maya, 'sam'] }
const group = { id: 2, member_ids: [maya, 'sam', 'lena'] }

// A stand-in for the app's database that answers the presences and statuses reads, and records how many reads ran.
const database = (presences: object[], statuses: object[]) => {
  const reads: string[] = []
  const db = {
    getExecutor: () => ({
      transformQuery: (node: unknown) => node,
      compileQuery: (node: unknown) => ({ sql: JSON.stringify(node), parameters: [] }),
      executeQuery: async (compiled: { sql: string }) => {
        reads.push(compiled.sql)
        return { rows: compiled.sql.includes('presences') ? presences : statuses }
      },
    }),
  }
  return { db, reads }
}

describe('otherMember', () => {
  it('names the other person of a one-to-one conversation alone', () => {
    expect(otherMember([oneToOne, group, { id: 3, member_ids: null }], { caller } as never)).toEqual(['sam', undefined, undefined])
  })
})

describe('othersLabel', () => {
  it('says a group’s other people with their presence and status, from one read each for the whole page', async () => {
    const { db, reads } = database(
      [
        { user_id: 'sam', status: 'online' },
        { user_id: 'lena', status: 'offline' },
      ],
      [{ user_id: 'lena', availability: 'automatic', text: 'On vacation', clears_at: null }],
    )
    const names = { sam: 'Sam Okafor', lena: 'Lena Fischer' }
    const labels = await othersLabel([oneToOne, group, { ...group, id: 4 }], { caller, db, memberNames: async () => names } as never)
    expect(labels).toEqual([undefined, 'Sam Okafor: Online; Lena Fischer: On vacation', 'Sam Okafor: Online; Lena Fischer: On vacation'])
    expect(reads).toHaveLength(2)
  })

  it('reads nothing for a page without groups', async () => {
    const { db, reads } = database([], [])
    expect(await othersLabel([oneToOne], { caller, db, memberNames: async () => ({}) } as never)).toEqual([undefined])
    expect(reads).toHaveLength(0)
  })
})
