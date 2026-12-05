import { createClient, type RelayEvent, type RelayNotice } from '@protobase/client'

// Follows the realtime relay as one person, as the app's pages do: the change notices and events of every channel
// their ticket lists. What arrives is kept, in order.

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
  const joined: string[] = []
  let status = 'connecting'
  const stop = client.relay.follow({
    onNotice: (notice) => notices.push(notice),
    onEvent: (event) => events.push(event),
    onJoined: (channel) => joined.push(channel),
    onStatus: (next) => (status = next),
  })
  if ((await within(['open'], (each) => each === status, 15_000)) === undefined) throw new Error(`The relay did not open: ${status}`)

  return {
    client,
    notices,
    events,
    notice: (matches: (notice: RelayNotice) => boolean, ms = 10_000) => within(notices, matches, ms),
    event: (matches: (event: RelayEvent) => boolean, ms = 10_000) => within(events, matches, ms),
    joined: (channel: string, ms = 10_000) => within(joined, (each) => each === channel, ms),
    stop,
  }
}
