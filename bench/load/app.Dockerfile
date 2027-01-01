# The app as the platform runs it: built with `protobase build` and served with `protobase serve dist` on Bun, in the
# release's dev image CI uses, which supplies Protobase and the host libraries one folder up. The repository's scripts,
# such as db:migrate, and bench/load/seed.ts run in it too.
FROM ghcr.io/prototeamhq/protobase-dev:0.176.0
USER root
WORKDIR /workspace/app
COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile
COPY . .
RUN bun run build
