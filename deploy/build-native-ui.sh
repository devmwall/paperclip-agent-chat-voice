#!/usr/bin/env bash
# Build from the exact upstream commit in an empty staging directory.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
source=$(realpath "${1:?Paperclip git checkout}")
dest=$(realpath -m "${2:?new staging directory}")
commit=1ffe1fecb0d2dab06987d89069fe502842f75d9b
version=v2026.1202.0
test "$(git -C "$source" rev-parse "refs/tags/$version^{commit}")" = "$commit"
mkdir "$dest"
git -C "$source" archive "$commit" | tar -x -C "$dest"
cd "$dest"
patch="$root/deploy/patches/$version-agent-chat.patch"
git apply --check "$patch"
git apply "$patch"
export PAPERCLIP_BUILD_COMMIT="$commit"
corepack pnpm@9.15.4 --filter @paperclipai/ui... install --frozen-lockfile
corepack pnpm@9.15.4 --filter @paperclipai/ui build
