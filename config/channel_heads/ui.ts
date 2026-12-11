import { view } from '@protobase/schema'
import type { channelHeads } from './data'

/** Channel heads are kept by the database as messages come, so they have no sidebar entry of their own. */
export const channelHeadsView = view<typeof channelHeads>('channel_heads')
  .names({ singular: 'Channel head', plural: 'Channel heads' })
  .nav({ hidden: true })
