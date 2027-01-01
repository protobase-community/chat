# Chat

A team chat app built on Protobase: a team signs in to its organization, talks in channels, private channels and direct
messages, and sees each other's messages arrive live, with @mentions, threads, shared files and images, and notifications of them,
who is online, away or busy, and who is typing, and calls each other with voice, video and screen sharing, peer to peer.
Start from it for a chat of your own, or read it to see how Protobase builds one: everything below is Protobase's own
features, with two pieces of server code of the app's own, the subscription that notifies people of messages and the
function that lets people into a conversation's call.

## Run it locally

You need [Bun](https://bun.sh) 1.4 and Docker. The `protobase` command and TypeScript are installed once, globally, and
run every app; the app itself installs only its own libraries and test tools, and `@protobase/types`, which gives your
editor and `tsc` their types.

```sh
bun add --global @protobase/cli@^0.176.0 typescript@^7.0.2
bun install
bun run db:up                     # Postgres 18 in Docker on port 55432; creates .env from .env.example
bun run db:migrate
bun run protobase users create you@example.com --role admin --generate-password
bun run seed                      # the demo organization: three people, their channels and direct message
bun run dev                       # http://localhost:5173
```

To start from an empty app instead, skip the seed: sign in, and the chat asks you to name your organization on one
screen, **Create your organization**, then opens its #general. Someone invited to an organization sees the invitation there
first, with **Join**. Each time you open the chat later, it opens your organization's #general.

The seed prints the passwords of the three demo people (`maya@example.com`, `sam@example.com` and
`lena@example.com`), once, when it creates them: sign in as two of them in two browsers to chat. Maya and Sam share
the private #launch and a direct message, which Lena and your own account do not see. Your own account
joins the demo organization as its admin and moderator, so you see the chat as a member too, can invite others from its
Members page, and can delete anyone's messages.
It runs again without doubling anything, keeping what you wrote, and needs your own account first, since the first
account is always the superuser. `bun run db:seed` resets the demo organization instead, as the hosted demo does every
hour: every message, thread, reaction, file, read position, channel and direct message in it goes, yours too, and the
seed's come back as new. Its members go back to the three demo people with their roles, so anyone else leaves it,
your own account too: `bun run seed` adds yours again. Other organizations and the accounts stay as they are. Set your
own `PROTOBASE_SECRET` in `.env` (`openssl rand -base64 32`): it also signs the files' upload tickets and download
links. Shared files are kept in `data/files/private`, which git ignores. `bun run db:down` stops the database.

Mention Sam as Maya, or write to Maya as Sam, and the other sees it in the bell in the top bar within a few seconds. In
#general, Sam's release notes have a thread: open it from **2 replies** under the message, reply in it as one of them,
and the other sees the count go up and, with the thread open, the reply arrive.
Press **Start call** in #general's header as one of them, then **Join** in the other's: what they write meanwhile goes
into #general beside the call. A call in the direct message rings the other person on whatever page they have open.
For push to the browser too, generate the Web Push keys and put them in `.env`, with an address push services can reach
you at, then start `bun run dev` again and press **Turn on** in the bell:

```sh
bun run protobase notifications vapid-keys   # prints PROTOBASE_VAPID_PUBLIC_KEY and PROTOBASE_VAPID_PRIVATE_KEY
```

```sh
PROTOBASE_VAPID_PUBLIC_KEY=...
PROTOBASE_VAPID_PRIVATE_KEY=...
PROTOBASE_VAPID_SUBJECT=mailto:you@example.com
```

Keep the private key out of the repository: anyone holding it can push to every subscribed browser. Without the keys
the bell still shows the notifications, and browsers get no push.

The tests import the config, so they need Protobase's packages, which `@protobase/types` does not have: run them in the
Protobase dev image. It has the same command and TypeScript too, so you can run the whole app in it instead of
installing them. After `bun run db:up`, on Linux or with Docker's host networking turned on:

```sh
docker run --rm -it --network host --user "$(id -u):$(id -g)" \
  -e HOME=/tmp -e BUN_INSTALL_CACHE_DIR=/tmp/bun-cache -v "$PWD:/workspace/app" -w /workspace/app \
  ghcr.io/prototeamhq/protobase-dev:0.176.0 bash
```

In that shell, run `bun install` first, which installs the test tools for the image's Linux, then `bun run test` or any
other command. Keep the app under `/workspace`, where the image has its packages.

Check a change with `bun run typecheck`, `bun run test`, `bun run build` and, after `bun run db:migrate`,
`bun run doctor`, as CI does. The tests in `test/` but `test/locales.test.ts` make a database of their own on
`DATABASE_URL`'s server and run the app on it with `protobase dev`; without a `DATABASE_URL`, `bun run test` runs the
unit tests alone and says so. `bun run test:unit` runs only the unit tests, `test/locales.test.ts` among them, and
`bun run test:app` only the rest of `test/`, which fail without a database.

`bun run test:roundtrip` measures how long a message takes from one person's post to another person's WebSocket, in a
channel they share and in a direct message, on the stack the app runs on in production: the built app under
`protobase serve`, Protobase's realtime relay, from the release Protobase Cloud runs, and an nginx edge in front of
both that passes the relay's socket routes to it (`test/roundtrip/compose.yml`), over the Postgres of
`docker-compose.yml`. Run it on the host, with the global `protobase` command: it starts the test itself in the dev
image, where `bun install` must have run. It needs Docker and ports 4000, 5180, 5181 and 55432; it starts them, prints the minimum, median, 95th
percentile and maximum of each path, and stops them again. It fails only when a message does not arrive within
5 seconds. `bun run test` and CI leave it out: it runs only with `CHAT_ROUNDTRIP_TEST=true`, which the script sets.

`bun run bench:load` (`bench/load/run.sh`) is a load benchmark: 10,000 members in one organization, 1,000 of them
signed in and connected to the realtime relay at once, sending and receiving messages, on the stack the app runs on in
production. It needs Docker alone, takes a few minutes and keeps every message's timings for questions later;
`bench/load/README.md` tells how to run it and read it.

## What it does

| Feature | Here |
| --- | --- |
| Organizations, joined by invitation, each seeing only its own channels | This version |
| Channels with a name and a topic, open to the whole organization | This version |
| A new organization starts with a #general channel, its creator's | This version |
| Someone in no organization names one in a single step and lands in its #general; the chat opens at #general | This version |
| A conversation filling the page beside the sidebar: its messages scroll, the composer stays at the bottom, and a Details link opens its members, Edit and Delete | This version |
| Messages with the author's name, avatar and time, one person's run of messages grouped | This version |
| Day dividers: "Today", "Yesterday", the date | This version |
| New messages arrive live; a reader who scrolled back keeps their place, sending jumps to the end | This version |
| "Load earlier messages", keeping the reader's place | This version |
| A composer of several lines: Enter sends, Shift+Enter adds a line | This version |
| @mentions of the organization's members, picked out in the message | This version |
| Message text with markdown formatting, such as bold, lists and code, and clickable links | This version |
| Private channels, which only their members see, read and post in; their creator adds and takes off members | This version |
| Direct messages between two or more people, under "Direct messages" and named after the other people | This version |
| Starting a direct message with the same people again opens the one they have | This version |
| Unread conversations in bold in the sidebar, with a count of their unread messages, updated live | This version |
| "typing…" beside a conversation in the sidebar while someone writes in it, wherever the reader is | This version |
| Opening a conversation on a "New messages" line above the first unread message | This version |
| Notifications of mentions and direct messages in the bell and as browser push, opening the conversation | This version |
| A bell in each conversation's header, a sheet at mobile width, where each reader picks how it notifies them: all new messages, mentions and direct messages, or nothing, and mutes it; a muted conversation shows dimmed in the sidebar | This version |
| `@channel` and `@here` in a channel's message box, listed above the members, which notify everyone in the channel or those of them online | This version |
| Editing and deleting one's own messages, "(edited)" under a changed one, both reaching others live | This version |
| Reacting with an emoji of a small set: each reaction's count under the message, who reacted on hover, one's own highlighted, live | This version |
| Files in messages, with or without text, picked with 📎, pasted, such as a screenshot, or dropped on the message box: images shown as previews, any other file as its name and size to download, at most 10 of up to 20 MB each | This version |
| On a touch screen, a tap or long-press on a message opens its actions, in a sheet at mobile width: react, reply in thread, copy its text, and edit or delete it where allowed | This version |
| Replying in a thread, in a panel beside the conversation, with mentions and files: the conversation shows under a message its number of replies and when the last came, both live | This version |
| Organization moderators, its owners and the admins they pick, who delete anyone's message in a conversation they read, never edit it | This version |
| Who is online, away or offline beside their name, in a direct message's header, the sidebar's direct messages and the Members page, which an organization's owners and admins open: online while a page of theirs shows, away while all are hidden, several tabs and devices counting as one | This version |
| "Set a status" in the profile menu: busy, do not disturb or a text such as "Having lunch", with when it clears, shown beside the name whether or not the person has a page open | This version |
| Do not disturb holds a person's push notifications, keeping them in the bell | This version |
| "Name is typing…" above the composer, and the thread's, while others write there | This version |
| Message search from the top bar: each result shows its text and opens the message's channel or direct message; "Search messages" in the profile menu lists every match, newest first, with where it was written. Only messages of conversations the reader may read are found | This version |
| Voice and video calls in a channel or direct message, with screen sharing, peer to peer between the browsers, for a small group: **Start call** in its header, or "Call in progress · 3 · Join" while one goes on, live | This version |
| The call beside the conversation's messages, above them on a phone, so what people write during a call is the conversation's own messages | This version |
| A direct message's call rings its other people on any page of the chat, with Accept and Decline, and a missed call stays in the bell; someone on do not disturb is not rung, and finds the call in their bell | This version |
| Guest links to a call, for a job interview: the guest gives their name, checks their microphone and camera, and waits until someone in the call lets them in, then sees only the call | This version |

<gap>A group direct message's row in the sidebar cannot show its people's dots and status marks because a sidebar mark naming more than one person is not implemented.</gap> Its tooltip says them, such as "Sam Okafor: Online; Lena Fischer: Away, On vacation", and so does the conversation's header.

<gap>The sidebar cannot mark more than a person's first 100 channels and 100 direct messages because unread counts over more conversations are not implemented.</gap>

<gap>A search result cannot open a reply's thread or scroll to the message because opening a conversation at a given message is not implemented.</gap> It opens the message's channel or direct message, where a reply's thread is on its first message.

<gap>The top bar's search cannot show the newest matches first because an order for the global search's results is not implemented.</gap> It shows the first five matches, oldest first; "Search messages" lists them all, newest first.

<gap>The messages list cannot drop its "New message" button because hiding a list's create button while the API takes creates is not implemented.</gap> Its form posts a message, mentioning nobody, into the channel or direct message chosen; messages are written in their conversation.

<gap>A conversation with more unread messages than one page of 50 cannot show its "New messages" line because opening on a message before the latest page is not implemented.</gap> It opens at the end, still bold in the sidebar until read there.

<gap>Old messages of someone who has left the organization cannot show their name because Protobase's lookup of former members is not implemented.</gap>

<gap>Phones cannot get push from the chat's own Android and iOS app because Protobase's push to them is not implemented.</gap> A browser gets it, and on iPhone the chat added to the Home Screen.

<gap>Making someone an organization admin cannot make them a moderator because app roles that follow the organization role are not implemented.</gap> An owner gives them the Moderator role on the Members page.

<gap>A thread's first message cannot be deleted while it has replies because keeping a deleted message's place in its thread is not implemented.</gap> Its replies go first, each deleted by its author or a moderator, so nobody's replies are deleted with it.

<gap>A notification of a reply cannot open its thread because the notification's link does not name the thread yet.</gap> It opens the conversation, where the thread's first message shows its replies.

<gap>Mentioning someone in an edit cannot notify them because notifying of edited messages is not implemented.</gap> The edit does count in their unread mentions.

<gap>A deleted message's notification cannot be taken back from the bell because withdrawing a sent notification is not implemented.</gap>

<gap>A message cannot be answered with any emoji outside the six of the set because an emoji picker is not implemented.</gap>

<gap>On a touch screen, part of a message's text cannot be selected because a Select text action is not implemented.</gap> Copy text in its actions copies the whole message.

<gap>The message box cannot show that it takes the files dragged over it because a drop highlight in Protobase's `Composer` is not implemented.</gap> Dropping them on it still adds them.

<gap>A file pasted outside the message box cannot be shared because taking pasted files anywhere else on the conversation's page is not implemented.</gap> Click into the box, then paste.

<gap>A sent message's files cannot be added to or taken off because editing a message's files is not implemented.</gap> Deleting the message deletes them.

<gap>A file's link on a page left open for over an hour cannot download it because renewing the signed links of an open conversation is not implemented.</gap> Reloading the page brings new ones.

<gap>An image's preview cannot be a smaller copy of it because image variants, which need the sharp package, are not implemented here.</gap> The preview loads the image itself, drawn at most 240 pixels high.

<gap>Someone who has the conversation open still gets a notification of its new messages because telling whether it is in front of them is not implemented.</gap>

<gap>A page cannot show someone's presence until it next changes because reading the presence of the people one shares an organization with is not implemented.</gap> Each person reads only their own presence record, and the others' reach a page as the relay tells of their changes.

<gap>Reactions cannot reach others at once under `protobase dev` because a change stream for its relay is not implemented.</gap> They arrive within 30 seconds there.

<gap>A message that arrives while the sidebar first counts unread messages cannot mark its conversation until the next count because Protobase's unread counts do not keep the notices heard meanwhile.</gap> Reconnecting or reloading counts again.

<gap>Deleting a message cannot lower its conversation's unread count because Protobase's unread counts do not count again after a deletion.</gap> Reconnecting or reloading counts again.

<gap>A thread's replies cannot be left out of a conversation's unread count because an unread count without replies is not implemented.</gap> Opening the conversation clears them; a reply that came after its last message read counts again after a reload.

## Connect an MCP client

1. Switch to the organization you want the client to work in.
2. Open **Account → Connected apps** and copy the MCP server URL. It ends in `/api/mcp`.
3. Add that URL as a remote HTTP server in your MCP client. Sign in to Chat in your browser and allow the connection.

The client uses your access in the organization you connected. It can read the channels, direct messages and threads
you can see, and find messages that mention you. It can post messages and replies, edit or delete your messages and
add or remove your reactions. Existing moderation permissions also apply. Every write prompts for approval and
declining leaves the chat unchanged. Writes require a client that supports MCP form elicitation on the 2026-07-28
protocol or later. A batch can contain up to 50 operations. Approval prompts show an excerpt of long message text.

Disconnect a client at any time from **Account → Connected apps**.

## How Protobase builds it

- **Organizations.** `auth.organizations` in `protobase.config.ts` turns on Protobase's
  [organizations](https://docs.protobase.net/reference/auth/#organizations): people work in one at a time, are invited
  from its own **Members** and **Invitations** pages in the profile menu, and sign in with its own sign-in page. Give
  an invited person the **Participant** role, which `config/roles.ts` lets read and start channels and direct messages
  and post in them, or the **Moderator** role, which does all that and deletes anyone's messages there.
  `create: 'everyone'` lets anyone signed in start an organization of their own, on Protobase's
  [first organization](https://docs.protobase.net/reference/auth/#first-organization-and-start-address) screen. `createDescription` explains what happens next and how to ask for an invitation.
- **Messages are found by Protobase's search.** `.search((r) => [r.body])` in `config/messages/data.ts` makes the top
  bar's [global search](https://docs.protobase.net/reference/ui-config/) find messages by their words, through the
  messages API with the reader's own access, so a private conversation's messages are found only by its members.
  `db/migrations/035_message_search.sql` adds the pg_trgm index the search reads. A result links to the message's
  channel or direct message: `.recordOpens([...])` in `config/messages/ui.ts` opens `/messages/<id>` in the first of
  them its fields fill. Its standard page, shown only when neither is in reach, links to them with its actions.
- **A new organization starts with #general.** `onOrganizationCreated` in `auth/hooks.ts`, Protobase's
  [auth hooks](https://docs.protobase.net/reference/auth/), adds a public #general, its creator's, when an organization is
  created, by any route, marked `is_default`. An organization made before it keeps the channels it has.
- **The chat opens at #general.** The Channels entry's `nav({ start: { filter: 'is_default = true' } })` in
  `config/channels/ui.ts` makes `/` open that channel, found through an index as every filter is
  ([sidebar](https://docs.protobase.net/reference/sidebar/#start-record)); creating or joining an organization reloads at `/`.
- **Each organization sees only its own.** Channels, direct messages and messages declare `.tenant((r) => r.organization_id)`
  ([data config](https://docs.protobase.net/reference/data-config/#resource)): every read is limited to the organization
  the session works in, and every create is stamped with it; no request may set it.
- **Nobody posts as someone else.** `.author((r) => r.author_id)` on channels, direct messages, messages and attachments, and
  `.author((r) => r.user_id)` on reactions, stamps the signed-in person's id on every create, and refuses a request
  that names the author.
- **Only its author changes a message.** The messages' update rule is the row filter `author_id = me`
  (`config/messages/data.ts`), the superuser's too, so changing someone else's message is the `404` of a key that does
  not exist, and `channel_id`, `direct_message_id` and `thread_id` refuse updates, so a message stays where it was
  posted. A database trigger stamps `edited_at` when its body or mentions change (`db/migrations/015_reactions.sql`),
  which the chat shows as "(edited)".
- **Moderators delete, participants their own.** `.owner((r) => r.author_id)` on messages and attachments names whose a
  record is, and `config/roles.ts` gives the Participant role `messages.delete.own` and `attachments.delete.own` and the
  Moderator role `messages.delete` and `attachments.delete`
  ([scoped capabilities](https://docs.protobase.net/reference/access/#capabilities)), so a participant's delete of
  someone else's message is a `404` and a moderator's goes through, the superuser's `*` too. The conversation parents
  still check every delete, so a moderator outside a private channel is refused with a `403`. Protobase's access rules
  see a session's app role, never the organization role (owner, admin or member), so moderating is a role of its own: a
  organization's creator holds every app role, Moderator included, and gives it to the admins they pick on the Members
  page. A session acts with one role at a time, so the Moderator role holds a participant's capabilities too, and
  someone holding both switches to it in the profile menu. An organization made before this version gives its owners the
  role with `bun run protobase organizations add-app-role moderator --to owners`.
- **Threads are messages too.** A reply is a message of its channel or direct message with `thread_id`, its thread's
  first message (`db/migrations/018_threads.sql`): it keeps its conversation, so the conversation parents decide who
  reads and writes it exactly as for the conversation's other messages, and a non-member's list of a private thread
  is empty. Composite foreign keys to the first message's `(id, channel_id)` and `(id, direct_message_id)` keep a reply
  in its thread's conversation, refusing another with a `409`, and a trigger refuses a reply to a reply with a `400`,
  so threads never nest. The conversation shows its flow, `isNull(thread_id)`, through an index of its messages
  outside threads, and a thread its replies through one by `thread_id`. Triggers keep the first message's
  `reply_count` and `last_reply_at`, so the change the live stream tells of that message brings its new count, and a
  message with replies is not deleted (its foreign keys answer `409`): nobody's replies go with it.
- **Reactions are records.** `reactions` (`config/reactions/data.ts`) holds one person's emoji under a message, an enum
  of six names that the chat draws from explicit labels (`config/reactions/labels.ts`). `.parent((r) => r.message_id, 'read')`
  reads the message as the reactor would, its own conversation parents included, so only those who read a message
  react to it or see its reactions; a unique `(message_id, user_id, emoji)` refuses the same reaction twice with a
  `409`; the delete rule is `user_id = me`, and nobody updates one. Deleting a message deletes its reactions
  (`on delete cascade`), which the live stream tells of too.
- **A conversation has members.** A private channel and a direct message keep their members' user ids in `member_ids`,
  a JSON list with a GIN index. Their read rules are row filters, `roles.can('channels.read').and((ctx) =>
  where.or(where.eq('kind', 'public'), where.has('member_ids', ctx.user.id)))` on channels and `has(member_ids, me)` on
  direct messages ([access](https://docs.protobase.net/reference/access/#rules-that-read-the-record)), so a list, a get
  and the sidebar show someone only the conversations they are in, the superuser too, and a get of another's is the
  `404` of a key that does not exist. The `members` field type picks them on the standard forms and shows them by name
  ([members](https://docs.protobase.net/reference/plugins/#members)). The database adds the creator, so they are always
  a member, and only public channels' names are unique, so a refused name tells nothing about a private one.
- **Only its creator changes a private channel.** Its update rule is a row filter too: the roles that update channels
  change public ones, and a private one only its creator, who adds and takes off members; `kind` never changes.
- **A message stays with its conversation's members.** A message points at a channel or a direct message, exactly one.
  `.parent((r) => r.channel_id, 'read')` and `.parent((r) => r.direct_message_id, 'read')` on messages check the
  conversation with the caller's own access on every post and narrow every read to the conversations they read, so a
  non-member's list of a private one's messages is empty, a get is a `404` and a post a `403`, and someone taken off a
  private channel stops reading it at once
  ([records that belong to another](https://docs.protobase.net/reference/access/#records-that-belong-to-another)).
- **One direct message per set of people.** `direct_messages.member_key`, a column the database generates from the
  sorted members, is unique in an organization, so starting one again with the same people is refused with a `409`.
- **Starting it again opens the one they have.** `.openExisting((r) => [r.organization_id, r.member_key])` in
  `config/direct_messages/data.ts` names that unique key, so the `409` gives its key to a caller who reads the
  conversation, and the create form opens it instead of saying it could not save. Someone outside it gets the plain
  `409`, though the starter is always in the set, so they never repeat one they are not in
  ([opening an existing record](https://docs.protobase.net/reference/data-config/#opening-an-existing-record)).
- **Files are records too.** `attachments` (`config/attachments/data.ts`) holds one file of a message in a
  [file field](https://docs.protobase.net/reference/files/), `f.file().maxSize(20_000_000)`, a text column holding the
  stored file's URI in Protobase's `private` storage, with `.derive()` writing an image's width and height, which the
  conversation page gives the preview so the messages do not jump as it loads. The page uploads each file picked,
  pasted or dropped at once, checking the size first so a larger file is refused with its name, size and the limit,
  and sends the message and its files in one [batch write](https://docs.protobase.net/reference/api/#batch-writes).
  `.parent((r) => r.message_id, 'read')` reads the message as the reader would, its conversation included, so only
  those who read a message list its files or get their links, which the API signs for them; a download checks the link
  and that the row still holds the file. A composite foreign key to the message's `(id, organization_id, author_id)`
  lets only its author add files (`db/migrations/017_attachments.sql`). A message of files alone has a null `body`,
  and a check at commit refuses one with neither text nor files. The foreign key refuses deleting a message that has
  files, so the page deletes its files first in the same batch: a delete through the API also schedules each stored
  file's deletion ([deleting files](https://docs.protobase.net/reference/files/#deleting-files)). Files show under the
  message's text: an image as a preview linking to it, any other file as a link that downloads it.
- **Realtime through a relay.** `realtime.relay` in `protobase.config.ts` hands every page's realtime connection to
  Protobase's [realtime relay](https://docs.protobase.net/reference/realtime-relay/), which holds the sockets, so the
  app and its database sleep while people stay connected and nobody writes; a write wakes the app, which tells the relay
  what changed. Each channel and direct message is a relay channel: a public channel, whose `member_ids` is null,
  reaches its whole organization (`organization: 'when-null'`), a private one and a direct message the people their
  `member_ids` lists, which `protobase migration` keeps in `realtime.members` (`db/migrations/038_changes_relay.sql`).
  A platform that runs the relay, such as Protobase Cloud, gives its address and keys as `PROTOBASE_REALTIME_RELAY_*`;
  `protobase dev` runs one of its own, and `bun run doctor` takes them from `.env`.
- **Live updates.** `.live()` on channels, direct messages, messages and reactions, with the jobs schema and change capture that
  `protobase migration` wrote (`db/migrations/008_jobs.sql` and `009_changes.sql`), tells each open page which records
  changed, only of its own organization and never their values: a message's change as a notice on its conversation's relay
  channel, so it reaches only those the conversation does, and a reaction over the relay's live query of reactions. The
  conversation page reads the new messages through the API as its reader
  ([live updates](https://docs.protobase.net/reference/live/)). Attachments, written and deleted only with their
  message, are not live: the page reads a message's files when the message shows.
- **Who is online, away or offline.** `presence` in `realtime.relay` has the relay report each person's presence,
  combined over their pages and devices: online while a page shows, away while all are hidden, offline once none is
  connected. Protobase keeps it in the chat's `presences` (`config/presences/data.ts`, `db/migrations/037_presences.sql`),
  one record per person that only the relay writes, and tells everyone who shares a channel with them of each change;
  each person reads their own record alone. Protobase draws the dot beside each member's status on the Members page and
  in a direct message's header. In the sidebar, the direct messages' marks read two
  [reader fields](https://docs.protobase.net/reference/data-config/#reader-fields) the server works out for the reader
  (`config/direct_messages/others.ts`): `other_member`, a one-to-one direct message's other person, so the row shows
  their dot, busy or do not disturb mark and, on hover, status text, and `others_label`, a group's people with their
  presence and status, which its row says in its tooltip, as of the sidebar's last read of its direct messages.
- **Setting a status.** `status: {}` in `protobase.config.ts` turns on Protobase's
  [status](https://docs.protobase.net/reference/status/), with the table `protobase migration` wrote
  (`db/migrations/021_status.sql`): "Set a status" in the profile menu, busy, do not disturb or a text, with when it
  clears. Protobase reads each member's status again every 15 seconds and draws it beside
  the name, the text in full for one person and on hover for several, and the Members page shows too. A status is the
  server's, so it shows while the person has no page open, and it clears itself at its time.
- **Do not disturb.** The chat's notifications go through `sendNotification`, which pushes nothing to a person on do
  not disturb and still keeps the notification in their history, so the bell shows it: the chat has no code of its own
  for it.
- **Who is typing.** `typing: true` on a conversation page sends and shows typing over the conversation's relay
  channel, `channels/<id>` or `direct_messages/<id>`, so only those it reaches hear it, a private channel's or a direct
  message's members alone: "Name is typing…" above the box, and a thread's own in its panel. `typing: true` in the
  sidebar's `nav` of channels and direct messages says "typing…" beside the conversation, wherever the reader is.
- **The conversation page.** `.record({ conversation })` in `config/channels/ui.ts` and `config/direct_messages/ui.ts`
  makes a conversation's record page Protobase's
  [conversation page](https://docs.protobase.net/reference/ui-config/#conversation-pages), with no component of the
  chat's own: the header, the messages under each author's name and time, day dividers, "Load earlier messages",
  the box that sends one with its mentions and files, which stays at the bottom while the messages scroll, the
  reactions, edits, deletes and threads, and the call. Both share their messages' options
  (`config/messages/conversation.ts`): a channel adds its topic beside its name, a direct message its people, each
  with their presence and status. `delete: { unless: 'reply_count > 0' }` offers no Delete on a thread's first
  message while it has replies, as the database refuses it too. The page reads messages newest first by `sent_at`,
  through an index of each conversation's flow (`db/migrations/034_messages_by_time.sql`).
- **Names from the organization's members.** A message stores its author and mentions as user ids, which the
  conversation page names from the members of the organization, without their addresses, as it does the people `@`
  lists.
- **Details.** The conversation page's header links to the conversation's standard page, its address with
  `?standard=true`, read rather than a form with `.recordMode('read')`, where a channel's topic and who reads it, a
  private channel's members and a direct message's people show, and **Edit** changes the name, topic and members. `nav({ recent: { orderBy: 'name asc', limit: 20 } })` lists the
  channels under the sidebar's Channels entry
  ([recent records](https://docs.protobase.net/reference/sidebar/#recent-records)).
- **"New message" in the sidebar.** `create: { label: 'New message' }` in the `nav` of `config/direct_messages/ui.ts`
  puts a link to the create form under the sidebar's Direct messages entry, for whoever may start one
  ([create link](https://docs.protobase.net/reference/sidebar/#create-link)).
- **Each reader's name for a direct message.** `.titleFrom('members', (r) => [r.member_ids])` in
  `config/direct_messages/ui.ts` titles a direct message by Protobase's built-in `members` rule: the names of the other
  people in it, so Maya sees "Sam Okafor" and Sam "Maya Jansen",
  in the sidebar, the breadcrumb and the page's heading
  ([titles per reader](https://docs.protobase.net/reference/ui-config/#titles-per-reader)).
- **Unread, counted as each reader.** `read_positions` (`config/read_positions/data.ts`) keeps how far each person has
  read each conversation, the newest message id: its read and update rules are the row filter `user_id = me`, the
  superuser's too, `.author()` stamps the person, `.parent(..., 'read')` keeps it to a conversation they read, and a
  database trigger only moves it forward, so an older tab never marks read messages unread. `unread: true` in the
  sidebar's `nav` of channels and direct messages has Protobase count each conversation's messages by others after the
  reader's position, as the reader, so a private conversation someone is not in never counts, and add the relay's
  notices of new messages without reading again
  ([typing and unread](https://docs.protobase.net/reference/sidebar/#typing-and-unread-from-the-relay)). The conversation page's `readPosition` reads the position on
  opening, opens on a "New messages" line above the first message after it by someone else, and moves the position
  to the newest message once the reader is at the end.
- **Notifications from the server.** `notifications: {}` in `protobase.config.ts` turns on Protobase's
  [notifications](https://docs.protobase.net/reference/notifications/): the bell in the top bar, each person's inbox, and
  push to the browsers they turn it on in through Web Push, with the tables `protobase migration` wrote
  (`db/migrations/014_notifications.sql`). Messages declare `.events((e) => [e.created()])`, and the subscription
  `notifyOfMessages` (`config/messages/notify.ts`, exported from `config/index.ts`) runs on the server for each
  `messages.created`, whoever wrote it, a reply in a thread too: it tells the people the message mentions, those
  `@channel` and `@here` reach, a direct message's other members, of a reply the others who wrote in its thread, and
  those who asked for every message (`told-of.ts`), never its author, of a private channel or direct message only its
  members, and of those only the organization's members whose roles read messages, since a notification shows the
  message's start. Each reader's notification setting of the conversation decides what reaches them: the conversation
  page's `notifications` keeps it in `notification_settings` (`config/notification_settings/`), set from the bell in
  its header, and its `mentionGroups` keeps the groups a message mentions in `mentioned_groups`
  (`config/messages/mention-groups.ts`). `@here` reaches those the relay reports online. It sends with
  `sendNotification(db, { userIds, inbox: true }, ...)`, a background job, a notification that names the sender, the
  channel or a direct message, whether in a thread, and the message's start, and links to the conversation's record page on `PROTOBASE_URL`
  (`notification.ts`). The demo seed turns change capture off while it writes, so its past messages notify nobody.
- **Calls on conversations.** `calls: { backend: { kind: 'peer' } }` in `protobase.config.ts` turns on Protobase's
  [calls](https://docs.protobase.net/reference/calls/) through its peer-to-peer media plugin, with no media server, and
  the `calls` schema `protobase migration` wrote (`db/migrations/023_calls.sql`). A call belongs to a channel or a
  direct message, and its page's `call` names the function that lets its caller in with `calls.join`,
  `functions/channel-call.ts` or `functions/direct-message-call.ts`, both `joinCall` of
  `config/conversations/join-call.ts`: Protobase reads the conversation as the caller, so someone who cannot read it, such as
  someone outside a private channel, is refused with the `404` of a conversation that does not exist, and someone
  who no longer can is out of the call within a minute. The function joins each person by their account's name, which
  guests see them by, lets them send their microphone, camera and screen, and lets them share guest links. A direct
  message's call rings its other people (`ring`) when that join starts it; a channel's rings no one. The page's header
  shows **Start call**, or "Call in progress · 2 · Join" while one goes on, and the page shows the call beside the
  messages, above them on a phone, while its address joins the call (`?call=join`). Ringing, its bell
  entries, do not disturb, the guest links and their lobby page (`/-/call-guest`) are all Protobase's; an organization's
  owner or admin turns guest links off for it on the organization page ("Guest links to calls"), which revokes every
  live one. A peer-to-peer call holds 8 people at most, since each browser sends its media to every other: it is made
  for interviews and small team meetings, not a company all-hands. Calls are tested in Chromium and Firefox only.
  Everyone in a call, guests too, can see each other's network addresses, as their browsers connect to each other.
  The chat sets no STUN or TURN server, so calls connect between browsers on one network only: for calls across
  ordinary home routers, add a STUN server to `iceServers` in `calls.backend` of `protobase.config.ts`, and behind a
  strict company firewall that lets no UDP through, a TURN server of your own, with short-lived credentials, since
  every member's browser receives them.
- **Records at their own address.** A channel is an ordinary record at `/channels/<id>` and a direct message at
  `/direct_messages/<id>`, each created with the standard form, so links and breadcrumbs work as for any record.
- **The demo seed** (`seed/`) creates its people and organization with Protobase's host functions (`createUser`,
  `createOrganization`, `addMember`) and writes the channels, the direct message and the messages in one transaction.
  The reset (`seed/reset-demo-organization.ts`) deletes the organization's rows in that same transaction first, and schedules
  the deletion of its files' stored bytes, which a delete in SQL does not.
- **No API around the rules.** `apiKeys: false` keeps the PostgREST-compatible API and its realtime off, even with keys
  in the environment: they run under the tables' grants and row-level security, which these tables do not have, rather
  than the resources' rules, so they would reach private conversations.

## Use it as a template

Press **Use this template** at the top of this page, then **Create a new repository**, to get your own copy with a
clean history. Clone it and run it as above. `AGENTS.md` holds the rules a coding agent follows when it changes the
app, and `bun run protobase skill install` gives it the Protobase docs of this version.

## Deploy it on Protobase Cloud

Push your copy to GitHub, then in the [console](https://console.protobase.net) press **New app** and pick **An existing
GitHub repository**. Protobase keeps the app in sync with the repository and deploys every push that passes
`db:migrate`, `typecheck`, `test` and doctor.

## Built with Protobase

[Protobase](https://github.com/PrototeamHQ/protobase) builds the app from a Postgres database and a typed config: each table's data config sits in
`config/<name>/data.ts` and its screens in `config/<name>/ui.ts`, all exported from `config/index.ts`, and
`protobase dev` and `protobase serve` serve the API and the app from them.

- Tested with Protobase **0.176.0**, and CI runs in the dev image of that release. The framework's code comes from the
  `protobase` command that runs the app, so a newer one within the range of `@protobase/types` in `package.json`
  updates the app with no change to its files. `tsconfig.json` extends the one in `@protobase/types`, and
  `protobase types` adds the app's own resource names. To move a copy of your own outside the range, install the new
  `@protobase/cli`, set the new range on `@protobase/types` and the new dev image wherever the repository names it, run
  `bun install`, then run `bun run protobase migration` and commit the snapshot and any migrations it writes. Run the
  same checks as CI before deploying. The [release notes](https://github.com/PrototeamHQ/protobase/releases) say what
  changed. [Versioning](https://docs.protobase.net/reference/versioning/) says how bundled and locked apps differ.
- Docs: [docs.protobase.net](https://docs.protobase.net). Source and issues: [PrototeamHQ/protobase](https://github.com/PrototeamHQ/protobase).

## Contributing

Contributions are welcome, from a typo to a new screen: see [CONTRIBUTING.md](CONTRIBUTING.md). A problem in Protobase
itself goes to [Protobase's issues](https://github.com/PrototeamHQ/protobase/issues).

## Licence

[Apache License 2.0](LICENSE).
