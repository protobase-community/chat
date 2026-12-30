// The parts of Protobase the scripts and tests use whose types @protobase/types leaves out. They run with the packages
// themselves, from the `protobase` command or the dev image.
declare module '@protobase/server/config-exports' {
  import type { createAdmin } from '@protobase/server'

  type AdminInput = Parameters<typeof createAdmin>[0]
  type Listed = 'resources' | 'views' | 'pages' | 'bottomBars' | 'subscriptions'

  export const configExports: (config: Record<string, unknown>) => Required<Pick<AdminInput, Listed>> & Pick<AdminInput, 'userMenu'>
}

declare module '@protobase/server/internal' {
  import type { AdminAuth, createAdmin, storageCleanupSchedule } from '@protobase/server'

  export const buildAuthenticator: (options: object, auth: AdminAuth) => Parameters<typeof createAdmin>[0]['authenticate']
  export const storageProvider: (
    options: object,
    env: Record<string, string | undefined>,
  ) => { name: string; provider: Parameters<typeof storageCleanupSchedule>[0][string] }
}

declare module '@protobase/client' {
  export type RelayNotice = { kind: 'create' | 'update' | 'delete' | 'undelete'; resource: string; key: string; channel: string }
  export type RelayEvent = { event: string; payload: Record<string, unknown>; from: { user: string; connection: string }; at: number; channel?: string; to?: string }

  type RelayHandlers = {
    onNotice?: (notice: RelayNotice) => void
    onEvent?: (event: RelayEvent) => void
    onPublished?: (published: { channel: string; event: string; payload: Record<string, unknown> }) => void
    onJoined?: (channel: string) => void
    onStatus?: (status: 'connecting' | 'open' | 'ended') => void
  }

  type RelayClient = {
    follow: (handlers: RelayHandlers) => () => void
    joined: (channel: string) => boolean
    join: (channel: string) => () => void
    send: (channel: string, event: string, payload: Record<string, unknown>) => Promise<void>
    presence: (next: 'online' | 'away') => void
    live: (handlers: { resources: readonly string[]; onChanges: (changes: { resource: string; key: string }[]) => void; onResync: () => void }) => () => void
  }

  export const createClient: (options: { baseUrl: string; headers: () => Record<string, string> }) => { relay: RelayClient }
}
