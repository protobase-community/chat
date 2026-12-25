# Load benchmark

How the chat holds up with many people at once: 10,000 members in one organization, of whom 1,000 are signed in, each
holding a socket to the realtime relay as an open page does, and sending messages to public channels and direct
messages. It measures how long each message takes from its post to every socket it reaches, and what the servers use
meanwhile.

```sh
bench/load/run.sh
```

It needs Docker with Compose and nothing else, so it runs the same on a laptop, a test server or a CI runner. Each run
starts from an empty database and removes its containers and database at the end, passed or not.

## What runs

`compose.yml`, as Protobase Cloud runs an app, each part in its own container so their CPU and memory count apart:

- `postgres`: Postgres 18, with `pg_stat_statements`, I/O and WAL timings in `pg_stat_io`, and every autovacuum of a
  second or more logged.
- `app`: the app built with `protobase build` and served with `protobase serve dist` on Bun (`app.Dockerfile`).
- `edge`: nginx in front of the app, as the platform's edge, passing the relay's socket routes to the relay.
- `relay`: the realtime relay's release Protobase Cloud runs.
- `loadgen` (`cmd/loadgen`, Go): the simulated clients. Each signs in with its password from an address of its own,
  as people on their own networks do, so the sign-in's limit per client applies to each apart. The clients open two
  direct messages each with the clients after them, take a ticket and connect. They wait for the app to settle,
  until a probe message reaches its socket within a second, since setting up leaves the app much to tell the relay,
  such as the members of every public channel. Then the load generator checkpoints Postgres, so its next timed
  checkpoint, 5 minutes on, falls after the run however long setting up took, and the clients send: at random moments,
  each message from a client picked at random, half to one of its direct messages and half to a public channel, at a
  rate that climbs over the warm-up and holds while measured.
- `sampler` (`cmd/sampler`, Go): every container's CPU and memory about once a second, from Docker,
  `pg_stat_statements` and the WAL every 5 seconds, what Postgres's processes wait on every 200 ms, and how long a
  fresh connection takes every second.

`seed.ts` makes the organization: an owner, the members, `member-1@load.test` onwards, and the public channels, #general
and `room-2` onwards. Every public channel reaches the whole organization, so a message there goes to every connected
client.

## Settings

From the environment: `LOAD_MEMBERS` (10000), `LOAD_CHANNELS` (10 public channels), `LOAD_ACTIVE` (1000 clients)
and `LOAD_RELAY_REQUEST_BYTES` (65536), the largest command the app may send the relay, which the platform sets by
plan; 65536 is the starter plan's. The app sends the relay every member of the organization with each message to a
public channel, about 350 KB for 10,000 members, so under the starter plan's limit those messages reach nobody; the
runs so far used `4194304`. After `--`, the load generator's flags, for example:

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
| `-checkpoint-limit` | `5m` | how long the checkpoint before the first send may take before the run fails |
| `-seed` | `1` | the seed of the random sends, so two runs send alike |

## What it writes

Each run's folder, `LOAD_RUN_DIR`, by default `bench/load/runs/<UTC time>`, keeps the raw records as CSV, times in
microseconds since the Unix epoch:

| File | One row per |
| --- | --- |
| `sends.csv` | message sent: its client, channel, when it was posted and answered, and any error |
| `deliveries.csv` | create notice of a message that reached a client's socket, and when |
| `clients.csv`, `memberships.csv` | client, with when it signed in, connected and any close; channel it joined |
| `phases.csv` | phase: sign-in, direct messages, connect, settle, checkpoint, warm-up, measured, drain |
| `containers.csv` | container sample: cumulative CPU nanoseconds and memory |
| `statements.csv`, `queries.csv` | statement in each `pg_stat_statements` snapshot; its text |
| `wal.csv` | WAL snapshot: cumulative records, full-page images, bytes, times the buffers were full, writes and fsyncs with their ms |
| `waits.csv` | state and wait event of each kind of Postgres process in a 200 ms sample, with how many were in it |
| `connects.csv` | fresh connection the sampler made: when, how many ms it took, and any error |
| `loadgen.json` | the load generator's settings and its own CPU time and peak memory |

`summary.sql` loads them into `run.duckdb` and writes `summary.txt`: deliveries made and missing, the latency to the
other members and back to the sender, the post's own time, the latency by 5 seconds as the rate climbs, the spread of
each client's latency and the slowest clients, the sockets that closed, each container's CPU and memory by phase, the
load generator's own use, the statements Postgres spent the most time on, its WAL by phase, how long fresh
connections took by phase, and what the busy connections waited on while measured. For other questions, open the run's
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
