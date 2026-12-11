import { view } from '@protobase/schema'
import type { unreads } from './data'

/** Unread marks are kept by the database as messages come and conversations are read, so they have no sidebar entry of their own. */
export const unreadsView = view<typeof unreads>('unreads')
  .names({ singular: 'Unread mark', plural: 'Unread marks' })
  .nav({ hidden: true })
