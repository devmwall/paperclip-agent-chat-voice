#!/bin/bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
dest=/opt/paperclip-voice
models="${1:?path to verified local models}"
models="$(realpath "$models")"
(cd "$models" && sha256sum -c "$root/deploy/models.sha256")
sudo install -d "$dest"/{server,models/whisper}
while read -r digest file; do
  sudo install -m 644 "$models/$file" "$dest/models/$file"
done < "$root/deploy/models.sha256"
sudo install -m 644 server/{audio,native_media,providers}.py "$dest/server/"
python=$(command -v "${PYTHON311:-python3.11}")
"$python" -c 'import sys; assert sys.version_info[:2] == (3, 11), "Python 3.11 required"'
sudo "$python" -m venv "$dest/venv"
sudo "$dest/venv/bin/python" -m pip install --disable-pip-version-check -r server/requirements.lock
if ! sudo test -e /etc/paperclip-voice/voice.env; then
  ice_address=$(tailscale ip -4)
  echo "VOICE_ICE_ADDRESS=$ice_address
VOICE_STT_DEVICE=cpu
VOICE_STT_COMPUTE=int8" | sudo tee /etc/paperclip-voice/voice.env >/dev/null
fi
sudo install -m 644 deploy/paperclip-native-voice.{service,socket} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now paperclip-native-voice.socket
sudo systemctl restart paperclip-native-voice.service
