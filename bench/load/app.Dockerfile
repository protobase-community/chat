# The app as the platform runs it: built with `protobase build` and served with `protobase serve dist` on Bun, the
# version CI uses. The repository's scripts, such as db:migrate, and bench/load/seed.ts run in it too.
FROM oven/bun:1.4.2
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build
