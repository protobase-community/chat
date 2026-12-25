import type { ReaderCompute } from '@protobase/schema'

export const authorNames: ReaderCompute<string> = async (rows, { memberNames }) => {
  const ids = rows.map((row) => String(row.author_id))
  const names = await memberNames([...new Set(ids)])
  return ids.map((id) => Object.hasOwn(names, id) ? names[id] : undefined)
}

type MentionedPerson = { id: string; name?: string }

export const mentionedPeople: ReaderCompute<MentionedPerson[]> = async (rows, { memberNames }) => {
  const mentions = rows.map((row) => (Array.isArray(row.mentions) ? row.mentions as string[] : []))
  const names = await memberNames([...new Set(mentions.flat())])
  return mentions.map((ids) => ids.map((id) => Object.hasOwn(names, id) ? { id, name: names[id] } : { id }))
}
