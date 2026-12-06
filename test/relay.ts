import { createClient, type RelayEvent, type RelayNotice } from '@protobase/client'

// Follows the realtime relay as one person, as the app's pages do: the change notices and events of every channel
// their ticket lists, and what the app publishes, such as presence on `people`. What arrives is kept, in order.

type Published = { channel: string; event: string; payload: Record<string, unknown> }

/** The first of `items` that `matches` within `ms`; undefined when none came. */
const within = async <T>(items: T[], matches: (item: T) => boolean, ms: number) => {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const found = items.find(matches)
    if (found !== undefined) return found
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return
}

export const followRelay = async (appUrl: string, headers: Record<string, string>) => {
  const client = createClient({ baseUrl: `${appUrl}/api/v1`, headers: () => headers })
  const notices: RelayNotice[] = []
  const events: RelayEvent[] = []
  const published: Published[] = []
  const joined: string[] = []
  let status = 'connecting'
  const stop = client.relay.follow({
    onNotice: (notice) => notices.push(notice),
    onEvent: (event) => events.push(event),
    onPublished: (each) => published.push(each),
    onJoined: (channel) => joined.push(channel),
    onStatus: (next) => (status = next),
  })
  if ((await within(['open'], (each) => each === status, 15_000)) === undefined) {
    stop()
    throw new Error(`The relay did not open: ${status}`)
  }

  return {
    client,
    notices,
    events,
    published,
    notice: (matches: (notice: RelayNotice) => boolean, ms = 10_000) => within(notices, matches, ms),
    event: (matches: (event: RelayEvent) => boolean, ms = 10_000) => within(events, matches, ms),
    heard: (matches: (each: Published) => boolean, ms = 10_000) => within(published, matches, ms),
    /** A channel joined after the socket opened, such as a new direct message. */
    joined: (channel: string, ms = 10_000) => within(joined, (each) => each === channel, ms),
    /** Whether the socket joined `channel` within `ms`, the ticket's channels included, which it joins after it opens. */
    member: async (channel: string, ms = 10_000) => (await within([channel], (each) => client.relay.joined(each), ms)) !== undefined,
    stop,
  }
}
