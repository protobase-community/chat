#!/usr/bin/env bash
# bench/load/run.sh: one load benchmark run, from an empty database to the run's records and summary. It builds the
# app and the tools, starts the stack of compose.yml, seeds the workspace, samples the servers while the load
# generator runs, writes summary.txt with summary.sql, and removes the stack and its database again, whether the run
# passed or not. The records and the servers' logs stay in the run's folder, LOAD_RUN_DIR, by default bench/load/runs/<UTC time>.
#
# Settings, from the environment: LOAD_MEMBERS (10000), LOAD_CHANNELS (10), LOAD_ACTIVE (1000), LOAD_UNREAD (true),
# LOAD_RELAY_REQUEST_BYTES (65536, the starter plan's limit on a command to the relay), and the load
# generator's flags after `--`, such as `-interval 30s -measure 60s` (`docker run chat-load-tools loadgen -h` lists
# them). It needs Docker with Compose, and nothing else on the host.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
members=${LOAD_MEMBERS:-10000}
channels=${LOAD_CHANNELS:-10}
active=${LOAD_ACTIVE:-1000}
request_bytes=${LOAD_RELAY_REQUEST_BYTES:-65536}
unread=${LOAD_UNREAD:-true}
[ "${1:-}" = -- ] && shift

export LOAD_RUN_DIR=${LOAD_RUN_DIR:-$here/runs/$(date -u +%Y%m%dT%H%M%SZ)}
mkdir -p "$LOAD_RUN_DIR/edge"
chmod 0777 "$LOAD_RUN_DIR/edge"
LOAD_RUN_DIR=$(cd "$LOAD_RUN_DIR" && pwd)
# The Docker daemon the sampler asks, the one this shell uses. The tools write the run's folder as this user: under
# rootless Docker, the containers' root is this user.
export DOCKER_SOCKET=$(docker context inspect --format '{{.Endpoints.docker.Host}}' | sed 's#^unix://##')
if docker info --format '{{.SecurityOptions}}' | grep -q rootless; then
  export LOAD_UID=0 LOAD_GID=0 DOCKER_GID=0
else
  # GNU stat on Linux, BSD stat on macOS.
  DOCKER_GID=$(stat -c %g "$DOCKER_SOCKET" 2>/dev/null || stat -f %g "$DOCKER_SOCKET")
  [ -n "$DOCKER_GID" ] || { echo "No group of the Docker socket $DOCKER_SOCKET" >&2; exit 1; }
  export LOAD_UID=$(id -u) LOAD_GID=$(id -g) DOCKER_GID
fi
export LOAD_PASSWORD=$(head -c 18 /dev/urandom | base64 | tr '+/' '-_')

compose() { docker compose -f "$here/compose.yml" --profile tools "$@"; }
# The servers' logs stay with the records, whether the run passed or not.
finish() {
  compose logs --no-color --timestamps postgres app edge relay changes sampler > "$LOAD_RUN_DIR/servers.log" 2>&1 || true
  compose down --volumes --remove-orphans
}
trap finish EXIT

{
  echo "commit=$(git -C "$here" rev-parse HEAD 2>/dev/null || echo unknown)"
  echo "members=$members"
  echo "channels=$channels"
  echo "active=$active"
  echo "relay_request_bytes=$request_bytes"
  echo "unread=$unread"
  echo "loadgen_flags=$*"
} > "$LOAD_RUN_DIR/settings.txt"

compose build
compose up --detach --wait postgres
compose exec -T postgres psql -q -U protobase -d chat -c 'create extension pg_stat_statements'
compose run --rm -T app bun run db:migrate
# The framework's own steps the snapshot records, such as the change capture's triggers, which `db:migrate` leaves out.
compose run --rm -T app bun run protobase migrate
# The changes service's keys: the live token key the app's ticket key gives, and the key the relay's connection to it
# carries. Then its publication of every table, and its own schema.
mkdir -p "$LOAD_RUN_DIR/changes"
compose run --rm -T app bun bench/load/live-key.ts > "$LOAD_RUN_DIR/changes/live.key"
head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n' > "$LOAD_RUN_DIR/changes/relay.key"
chmod 0644 "$LOAD_RUN_DIR/changes/live.key" "$LOAD_RUN_DIR/changes/relay.key"
# Its generated columns too: a live table logs its old rows whole, and Postgres refuses to write a table whose
# replica identity holds a generated column the publication leaves out, such as direct_messages.member_key.
compose exec -T postgres psql -q -U protobase -d chat -c 'create publication protobase_changes for all tables with (publish_generated_columns = stored)'
compose run --rm -T changes --config /etc/protobase-changes/changes.json --migrate
compose run --rm -T -e LOAD_MEMBERS="$members" -e LOAD_CHANNELS="$channels" -e LOAD_UNREAD="$unread" -e LOAD_PASSWORD app \
  bun run protobase run bench/load/seed.ts
compose run --rm -T -e LOAD_RELAY_REQUEST_BYTES="$request_bytes" app bun bench/load/relay-apps.ts > "$LOAD_RUN_DIR/relay-apps.json"
compose up --detach --wait changes app edge relay

compose up --detach sampler
compose run --rm -T loadgen -active "$active" "$@"
compose stop sampler
compose run --rm -T summary > "$LOAD_RUN_DIR/summary.txt"

cat "$LOAD_RUN_DIR/summary.txt"
echo "The run's records: $LOAD_RUN_DIR"
