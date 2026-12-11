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

# A pack of the same commit need not have the same bytes, so each @protobase package's integrity in the lockfile is
# made the tarball's own; every other package stays as it was locked.
node - "$app/bun.lock" "$packs" <<'EOF'
const { createHash } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const path = require('node:path')
const [lockFile, packs] = process.argv.slice(2)
const integrity = Object.fromEntries(
  JSON.parse(readFileSync(path.join(packs, 'packages.json'), 'utf8')).map(({ name, tarball }) => [name, `sha512-${createHash('sha512').update(readFileSync(path.join(packs, tarball))).digest('base64')}`]),
)
const lines = readFileSync(lockFile, 'utf8').split('\n').map((line) => {
  const name = /^\s+"(@protobase\/[^"]+)": \["@protobase\//.exec(line)?.[1]
  return name && integrity[name] ? line.replace(/"sha512-[^"]+"\]/, `"${integrity[name]}"]`) : line
})
writeFileSync(lockFile, lines.join('\n'))
EOF
rm -rf "$app/node_modules/@protobase"
(cd "$app" && bun install)
echo "The app now runs Protobase from $checkout at $commit"
