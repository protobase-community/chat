#!/usr/bin/env bash
# bench/load/protobase-local.sh <protobase checkout>: points the app at a local build of Protobase, so a benchmark run
# measures a Protobase change before it is released. It packs every package of the checkout into
# bench/load/protobase/<commit>/, then has each @protobase dependency, and each one those packages need of each other,
# taken from those tarballs, and installs them. The tarballs are not committed; run it again after the checkout changes. It needs Bun and Node.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
app=$(cd "$here/../.." && pwd)
checkout=$(cd "${1:?usage: bench/load/protobase-local.sh <protobase checkout>}" && pwd)
# A folder per commit, so a new build has new paths, which the install takes up instead of the copies it has.
commit=$(git -C "$checkout" rev-parse --short HEAD)
packs="$here/protobase/$commit"

rm -rf "$here/protobase"
mkdir -p "$packs"
(cd "$checkout" && node scripts/publish.mjs --pack --out "$packs")

# Every packed package at the version it was packed at, which the CLI checks they all share, taken from its tarball
# through an override, the app's own dependencies and those of the packages alike.
PROTOBASE_COMMIT=$commit node - "$app/package.json" "$packs/packages.json" <<'EOF'
const { readFileSync, writeFileSync } = require('node:fs')
const [manifestFile, listFile] = process.argv.slice(2)
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'))
const packed = JSON.parse(readFileSync(listFile, 'utf8'))
for (const group of ['dependencies', 'devDependencies']) {
  for (const { name, version } of packed) if (manifest[group]?.[name]) manifest[group][name] = version
}
manifest.overrides = { ...manifest.overrides, ...Object.fromEntries(packed.map(({ name, tarball }) => [name, `file:./bench/load/protobase/${process.env.PROTOBASE_COMMIT}/${tarball}`])) }
writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`)
EOF

(cd "$app" && bun install)
echo "The app now runs Protobase from $checkout at $commit"
