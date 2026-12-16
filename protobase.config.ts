import { defineConfig } from '@protobase/config'

// The whole app, as one object. Its resources are in config/ and its roles in config/roles.ts; its address and secret
// are Protobase's defaults, PROTOBASE_URL and PROTOBASE_SECRET (see .env.example).
export default defineConfig({
  name: 'Chat',
  auth: {
    // `admin` is the superuser, in every workspace; `participant` is held per workspace, given with each invitation, and
    // `moderator` too, which a workspace's creator holds and gives to its admins: it deletes anyone's messages there, and
    // gives `participant` without holding it, so an admin who is only a moderator invites people who read and write.
    roles: { admin: 'Superuser', participant: 'Participant', moderator: { label: 'Moderator', grants: ['participant'] } },
    // A workspace is an organization: people join one by invitation and see only its channels and messages. Someone in
    // none names their first on one screen, then lands in its #general (the Channels entry's start record). `default`
    // stands in for every workspace only if organizations are ever turned off; nobody is its member.
    organizations: {
      enabled: true,
      create: 'everyone',
      default: { id: 'main', name: 'Main', slug: 'main' },
      names: { singular: 'Workspace', plural: 'Workspaces' },
      createDescription:
        'A workspace holds your team’s channels and direct messages. Next, you land in #general. To join an existing ' +
        'workspace instead, ask someone in it to invite the email you signed in with.',
      // Owners and admins invite their team from the sidebar, several addresses at once, and whoever accepts reads and
      // writes the workspace's channels straight away.
      sidebarInvite: true,
      invitationAppRoles: ['participant'],
    },
  },
  // No PostgREST-compatible API: it runs under the tables' row-level security, which these tables do not have, rather
  // than the resources' access rules, so a key set in the environment must not turn it on.
  apiKeys: false,
  // The bell and browser push: config/messages/notify.ts tells people of the messages that mention them or write to them.
  notifications: {},
  // "Set a status" in the user menu: busy, do not disturb or a text such as "Having lunch", which the workspace sees beside
  // the person's name; do not disturb holds their push notifications, keeping them in the bell.
  status: {},
  // Voice and video calls in channels and direct messages, joined through functions/channel-call.ts and functions/direct-message-call.ts, straight between the
  // browsers: no media server. Without a STUN server in `iceServers`, only browsers on the same network connect.
  calls: { backend: { kind: 'peer' } },
  // People stay connected through the realtime relay, so the app and its database sleep while nobody writes. A public
  // channel (null `member_ids`) reaches its whole workspace, a private one and a direct message only the people listed;
  // the conversation pages' typing goes over them. The relay reports who is online, away or offline into
  // config/presences/data.ts. Its address and keys are the platform's PROTOBASE_REALTIME_RELAY_* variables, and so is its id,
  // which `protobase dev` reads from the config alone: it runs a relay of its own, for `chat`.
  realtime: {
    relay: {
      app: process.env.PROTOBASE_REALTIME_RELAY_APP ?? 'chat',
      channels: {
        channels: { members: { field: 'member_ids', organization: 'when-null' }, mentions: 'mentions' },
        direct_messages: { members: { field: 'member_ids' }, mentions: 'mentions' },
      },
      presence: { resource: 'presences', user: 'user_id', status: 'status', at: 'since' },
    },
  },
})
