# The app as the platform runs it: built with `protobase build` and served with `protobase serve dist` on Bun, the
# version CI uses, on the local build of Protobase bench/load/protobase-local.sh packed. The repository's scripts, such as db:migrate, and bench/load/seed.ts run in it too.
FROM oven/bun:1.4.2
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
# The local build of Protobase the app runs, which bench/load/protobase-local.sh packs here.
COPY bench/load/protobase/ bench/load/protobase/
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build
