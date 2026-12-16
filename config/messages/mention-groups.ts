/**
 * The groups `@` offers in a channel's box above its members: `@channel`, everyone who reads the channel, and `@here`,
 * those of them online. config/messages/notify.ts says whom each reaches.
 */
export const mentionGroups = [
  { key: 'channel', label: 'Notify everyone in this channel' },
  { key: 'here', label: 'Notify everyone online in this channel' },
] as const

export type MentionGroup = (typeof mentionGroups)[number]['key']

const keys: readonly string[] = mentionGroups.map((group) => group.key)

/** Whether a message's mentioned groups are what the box gives: an array of distinct keys of `mentionGroups`. */
export const groupKeys = (groups: unknown) =>
  Array.isArray(groups) && new Set(groups).size === groups.length && groups.every((key) => typeof key === 'string' && keys.includes(key))
