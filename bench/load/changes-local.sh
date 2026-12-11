#!/usr/bin/env bash
# bench/load/changes-local.sh: fetches the protobase-changes release the stack runs into bench/load/changes/, which is
# not committed. Its repository is private, so it needs the GitHub CLI signed in with access to it.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
version=${LOAD_CHANGES_VERSION:-v0.1.1}
mkdir -p "$here/changes"
gh release download "$version" --repo PrototeamHQ/protobase-changes --pattern protobase-changes-linux-amd64 --output "$here/changes/protobase-changes" --clobber
chmod +x "$here/changes/protobase-changes"
echo "protobase-changes $version is in $here/changes"
