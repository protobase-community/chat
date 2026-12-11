#!/usr/bin/env bash
# bench/load/changes-local.sh [protobase-changes checkout]: puts the protobase-changes binary the stack runs into
# bench/load/changes/, which is not committed. Without a checkout it fetches the release LOAD_CHANGES_VERSION (v0.1.1):
# its repository is private, so that needs the GitHub CLI signed in with access to it. With one, it builds that
# checkout in a Go container, so a run measures a change of the service before it is released.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$here/changes"
if [ $# -gt 0 ]; then
  checkout=$(cd "$1" && pwd)
  docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -e CGO_ENABLED=0 -e GOFLAGS=-buildvcs=false \
    -v "$checkout:/src:ro" -v "$here/changes:/out" -w /src golang:1.27.5-alpine \
    go build -trimpath -ldflags '-s -w' -o /out/protobase-changes ./cmd/protobase-changes
  echo "protobase-changes from $checkout at $(git -C "$checkout" rev-parse --short HEAD) is in $here/changes"
  exit 0
fi
version=${LOAD_CHANGES_VERSION:-v0.1.1}
gh release download "$version" --repo PrototeamHQ/protobase-changes --pattern protobase-changes-linux-amd64 --output "$here/changes/protobase-changes" --clobber
chmod +x "$here/changes/protobase-changes"
echo "protobase-changes $version is in $here/changes"
