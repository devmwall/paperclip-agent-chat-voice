#!/usr/bin/env bash
# Keep old hashed chunks so that open tabs can finish using the previous UI.
set -euo pipefail
src=$(realpath "${1:?tested ui/dist directory}")
pkg=${PAPERCLIP_SERVER_DIR:-/opt/paperclip/app/node_modules/@paperclipai/server}
version=$(node -p "require('$pkg/package.json').version")
test "$version" = 2026.1202.0
test -s "$src/sw.js" && test -s "$src/index.html"
dst="$pkg/ui-dist"
backup="/var/backups/paperclip-voice/ui-$(date -u +%Y%m%dT%H%M%SZ)"
sudo install -d -m 700 "$backup"
sudo cp -a "$dst/index.html" "$dst/sw.js" "$backup/"
sudo cp -r "$src/assets/." "$dst/assets/"
for file in index.html sw.js; do
  sudo install -m 644 "$src/$file" "$dst/.$file.native-new"
  sudo mv -f "$dst/.$file.native-new" "$dst/$file"
done
echo "Previous board entry points: $backup"
