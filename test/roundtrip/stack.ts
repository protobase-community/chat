import { tmpdir } from 'node:os'
import { join } from 'node:path'

// The stack the round trip runs on, as Protobase Cloud runs an app: the realtime relay and an nginx edge in front of
// the app, from test/roundtrip/compose.yml, over the repository's Postgres, and the built app on the host. The edge is
// the app's address: it passes the relay's socket routes to the relay and everything else to the app. Its keys are this
// test's own, made for no other relay.

/** The address people reach the app at: the edge. */
export const appUrl = 'http://localhost:5180'
/** Where the edge reaches `protobase serve` on the host. */
export const appPort = 5181
/** The relay's app commands, published on the host as on the platform's private network. */
export const relayUrl = 'http://localhost:4000'
/** The relay's apps file, which `protobase relay app` writes before the relay starts. */
export const appsFile = join(tmpdir(), 'chat-roundtrip-apps.json')

/** The app's secret and its settings for the relay, as the platform gives them to an app's route. */
export const appEnv = {
  PROTOBASE_SECRET: 'roundtrip-secret-of-the-app-for-this-test-only',
  PROTOBASE_REALTIME_RELAY_ENABLED: 'true',
  PROTOBASE_REALTIME_RELAY_URL: relayUrl,
  PROTOBASE_REALTIME_RELAY_APP: 'chat',
  PROTOBASE_REALTIME_RELAY_API_KEY: 'roundtrip-relay-api-key-of-32-characters',
  PROTOBASE_REALTIME_RELAY_TICKET_KEY: 'roundtrip-relay-ticket-key-of-32-characters',
  PROTOBASE_REALTIME_RELAY_PRESENCE_KEY: 'roundtrip-relay-presence-key-of-32-chars',
}
