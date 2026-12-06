#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
export VOICE_ACCESS_FILE=/etc/paperclip-voice/access.json
if ! test -r "$VOICE_ACCESS_FILE"; then
  echo "Configure $VOICE_ACCESS_FILE from deploy/access.example.json before installing." >&2
  exit 1
fi
(cd bridge && npm ci && npm run build)
id paperclip-voice >/dev/null 2>&1 || sudo useradd --system --user-group --no-create-home --shell /usr/sbin/nologin paperclip-voice
state=/var/lib/paperclip/voice-bridge
sudo install -d -m 700 -o paperclip -g paperclip "$state"
sudo install -d /opt/paperclip-voice/bridge
sudo cp -R bridge/{package.json,package-lock.json,dist,node_modules} /opt/paperclip-voice/bridge/
