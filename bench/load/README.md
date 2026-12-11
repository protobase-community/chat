# Load benchmark

How the chat holds up with many people at once: 10,000 members in one workspace, of whom 1,000 are signed in, each
holding a socket to the realtime relay as an open page does, and sending messages to public channels and direct
messages. It measures how long each message takes from its post to every socket it reaches, and what the servers use
meanwhile.

```sh
bench/load/protobase-local.sh ../protobase   # once, and after the Protobase checkout changes
bench/load/changes-local.sh                  # once; or with a protobase-changes checkout, to build it
bench/load/run.sh
```

The app runs on a local build of Protobase: `protobase-local.sh` packs every package of a Protobase checkout into
`bench/load/protobase/<commit>/` and points the app's dependencies at those tarballs, so a run measures a Protobase
change before it is released. `changes-local.sh` fetches the protobase-changes release into `bench/load/changes/`
with the GitHub CLI, as its repository is private, or builds a checkout of it given as its argument. Neither folder is committed. After that, a run needs Docker with
Compose and nothing else, so it runs the same on a laptop, a test server or a CI runner. Each run
starts from an empty database and removes its containers and database at the end, passed or not.

## What runs

`compose.yml`, as Protobase Cloud runs an app, each part in its own container so their CPU and memory count apart:

- `postgres`: Postgres 18, with `pg_stat_statements`.
- `app`: the app built with `protobase build` and served with `protobase serve dist` on Bun (`app.Dockerfile`).
- `edge`: nginx in front of the app, as the platform's edge, passing the relay's socket routes to the relay.
- `relay`: the realtime relay's release Protobase Cloud runs.
- `changes`: protobase-changes, following Postgres's logical replication through a slot and a publication of every
  table, generated columns included. It matches each change with the live queries the relay registers and sends the
  relay what each may see. `changes.json` is its config; the run's `changes/` folder holds the live token key, derived
  from the app's ticket key (`live-key.ts`), and the key the relay's connection carries.
- `loadgen` (`cmd/loadgen`, Go): the simulated clients. Each signs in with its password from an address of its own,
  as people on their own networks do, so the sign-in's limit per client applies to each apart. The clients open two
  direct messages each with the clients after them, take a ticket and connect. They wait for the app to settle,
  until a probe message reaches its socket within a second, since setting up leaves the app much to tell the relay,
  such as the members of every public channel. Then they send: at random moments,
  each message from a client picked at random, half to one of its direct messages and half to a public channel, at a
  rate that climbs over the warm-up and holds while measured.
- `sampler` (`cmd/sampler`, Go): every container's CPU and memory about once a second, from Docker, and
  `pg_stat_statements` every 5 seconds.

`seed.ts` makes the workspace: an owner, the members, `member-1@load.test` onwards, and the public channels, #general
and `room-2` onwards. Every public channel reaches the whole workspace, so a message there goes to every connected
client.

## Settings

From the environment: `LOAD_MEMBERS` (10000), `LOAD_CHANNELS` (10 public channels), `LOAD_ACTIVE` (1000 clients),
`LOAD_UNREAD` (each channel starts with one message; `true`: no member has read it, as in a busy workspace; `false`:
every member read up to it, as right after everyone read everything) and `LOAD_RELAY_REQUEST_BYTES` (65536), the largest command the app may send the relay, which the platform sets by
plan; 65536 is the starter plan's. Before the channels stopped noticing messages, the app sent the relay every member
of the workspace with each message to a public channel, about 350 KB for 10,000 members, so under the starter plan's
limit those messages reached nobody and runs used `4194304`. After `--`, the load generator's flags, for example:

```sh
LOAD_ACTIVE=2000 bench/load/run.sh -- -interval 30s -measure 2m
```

| Flag | Default | |
| --- | --- | --- |
| `-interval` | `1m` | how often each client sends, on average, at the full rate |
| `-warmup` | `30s` | the climb to the full rate, not measured |
| `-measure` | `30s` | the full rate, measured |
| `-drain` | `10s` | listening after the last send, for late deliveries |
| `-direct-share` | `0.5` | the share of messages to direct messages |
| `-direct-partners` | `2` | the direct messages each client opens |
| `-setup-concurrency` | `8` | clients signing in or connecting at once; more runs the app out of database connections |
| `-settle-limit` | `10m` | how long the app may take to settle before the run fails |
| `-seed` | `1` | the seed of the random sends, so two runs send alike |
| `-live` | off | each client opens one of its public channels, spread alike over them, and follows it and its unread marks over live queries, as the chat's pages do |

## What it writes

Each run's folder, `LOAD_RUN_DIR`, by default `bench/load/runs/<UTC time>`, keeps the raw records as CSV, times in
microseconds since the Unix epoch:

| File | One row per |
| --- | --- |
| `sends.csv` | message sent: its client, channel, when it was posted and answered, and any error |
| `deliveries.csv` | message that reached a client's socket, when, and `via`: its create notice on a channel (`notice`), its row on the live query of the conversation the client has open (`live`), or the change of the client's unread mark it made (`unread`) |
| `opens.csv`, `topic_ends.csv` | with `-live`: client, with the conversation it has open; end of a live topic, with the relay's reason |
| `clients.csv`, `memberships.csv` | client, with when it signed in, connected and any close; channel it joined |
| `phases.csv` | phase: sign-in, direct messages, connect, settle, warm-up, measured, drain |
| `containers.csv` | container sample: cumulative CPU nanoseconds and memory |
| `statements.csv`, `queries.csv` | statement in each `pg_stat_statements` snapshot; its text |
| `tables.csv`, `wal.csv` | table in each snapshot, with the rows it inserted, updated and deleted, triggers' included; the WAL written and the commits |
| `loadgen.json` | the load generator's settings and its own CPU time and peak memory |

`edge/requests.tsv` holds each request the app answered with its time at the edge, and `servers.log` a tenth of the
database's statements with their duration; `timings.sql` gives each type's median and 99th percentile from them:

```sh
docker run --rm -v "$PWD/bench/load/runs/<run>:/records" -v "$PWD/bench/load/timings.sql:/timings.sql:ro" -w /records chat-load-tools duckdb run.duckdb -f /timings.sql
```

`summary.sql` loads them into `run.duckdb` and writes `summary.txt`: deliveries made and missing, the latency to the
other members and back to the sender, the post's own time, the latency by 5 seconds as the rate climbs, the spread of
each client's latency and the slowest clients, the sockets that closed, each container's CPU and memory by phase, the
load generator's own use, and the statements Postgres spent the most time on. For other questions, open the run's
database:

```sh
docker run --rm -it -v "$PWD/bench/load/runs/<run>:/records" -w /records chat-load-tools duckdb run.duckdb
```

`servers.log` holds the servers' logs and `settings.txt` the run's settings.

Only the load generator's clock times a message, from its post to the notice on each socket, so the latency needs no
clocks in step. The load generator and the servers share the machine's CPUs: `loadgen` in the summary shows what it
took.

## Profiles

CPU profiles are not part of a run, since profiling slows what it measures. When they come, they come as a run of
their own: the app under Bun's `--cpu-prof`, and the relay, which serves no pprof, sampled with `perf` from outside
its container.
