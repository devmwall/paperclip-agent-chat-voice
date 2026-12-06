# Prepare a self-hosted Paperclip board

Use this guide after installing the package from the [README](../README.md). All commands run on the **Paperclip server**. It is okay to install the npm package before provisioning speech; npm does not start system services, download models, or modify your board.

```bash
export VOICE_PACKAGE=/opt/paperclip-plugins/node_modules/paperclip-plugin-agent-chat-voice
```

## 1. Authorize a board user and agents

The supplied policy supports one board user in one company, with any number of explicitly authorized agents. Copy the example and edit the copy:

```bash
sudo install -d /etc/paperclip-voice
# On a new installation only; keep an existing policy on upgrades.
sudo cp -n "$VOICE_PACKAGE/deploy/access.example.json" /etc/paperclip-voice/access.json
sudoedit /etc/paperclip-voice/access.json
```

Replace `YOUR_BOARD_USER_ID` with the **user** ID from the signed-in board’s `/api/auth/get-session`, and `YOUR_COMPANY_UUID` with the company ID. Use each existing agent’s UUID in both `nativeAgents` and `agents`. Use IDs from your board’s company and agent records, not the company URL prefix or an agent display name. For each agent, set a display name and default Kokoro voice (`af_heart`, `af_bella`, `am_adam`, or `am_michael`). Do not put passwords or API keys in this file.

Paperclip and the speech service must be able to read the policy; administrators own and edit it. The worker checks the signed-in board user, company, and agent on each media request. **Enable voice for all agents** cannot grant access outside this list.

## 2. Start local speech

The reference installation assumes a `paperclip` service account/group, systemd, Tailscale with a `tailscale0` interface, and a Python 3.11 installation outside home directories (`ProtectHome=true`). Python 3.11.15 was used for qualification. Install Python’s `venv` support, `curl`, and `/usr/bin/espeak-ng` using your OS package manager. The browser needs HTTPS and permission to reach the host’s tailnet address over UDP. There is no STUN/TURN relay.

```bash
models="$HOME/.cache/paperclip-voice/models"
bash "$VOICE_PACKAGE/deploy/fetch-models.sh" "$models"
bash "$VOICE_PACKAGE/deploy/install-server.sh" "$models"
```

The first command fetches the pinned [Whisper](https://huggingface.co/Systran/faster-whisper-base.en) and [Kokoro](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0) assets and checks their hashes. The second verifies them again, installs the Python dependencies, and configures the `paperclip-voice` service account and private socket. Set `PYTHON311=/absolute/path/to/python3.11` if the interpreter is not on `PATH`.

The speech service has no board credential. Signaling passes through a Unix socket restricted to the Paperclip account; audio travels over encrypted WebRTC. The service does not store raw recordings. Text submitted to a chat remains subject to Paperclip’s normal history and provider policies.

## 3. Add the board’s chat slots

Skip this step if your board already has this version’s `agent-chat-toolbar` and `agent-chat-comment` mounts. The stock `v2026.1202.0` UI does not expose the composer to plugins. The patch changes the **board frontend only**; Voice supplies its own controls.

With Node 24.23.0, Git, and Corepack available on `PATH`:

```bash
work=$(mktemp -d)
git clone --depth 1 --branch v2026.1202.0 https://github.com/paperclipai/paperclip.git "$work/paperclip"
bash "$VOICE_PACKAGE/deploy/build-native-ui.sh" "$work/paperclip" "$work/build"
bash "$VOICE_PACKAGE/deploy/publish-board-ui.sh" "$work/build/ui/dist"
```

The build checks the upstream commit and uses pnpm 9.15.4 with the frozen upstream lockfile. The publish script verifies the installed server version, keeps old hashed assets for open tabs, and prints the backup location for `index.html` and `sw.js`. Set `PAPERCLIP_SERVER_DIR` to your installed `@paperclipai/server` package directory if it differs from `/opt/paperclip/app/node_modules/@paperclipai/server`.

If you maintain a customized board UI, apply `deploy/patches/v2026.1202.0-agent-chat.patch` to your matching source tree and build it with your existing changes. Publishing a clean upstream build would replace those customizations.

Return to [Install, step 3](../README.md#install) to register the plugin and test it.

## Maintenance

| Change or symptom | Action |
| --- | --- |
| Roster changed | Update the root-owned policy and reload the plugin (disable/enable) to refresh the settings schema. The same package works on every host; the roster is read on the board, never baked into the tarball. |
| Plugin UI or settings update | For an npm install in Paperclip, use `paperclipai plugin upgrade asbilled.session-bridge`. For a local-path install, update the package at the same path and reload the plugin. To switch from a local path to npm, end active calls, use a regular (non-purge) uninstall, then install `paperclip-plugin-agent-chat-voice` by name. Paperclip restores the existing plugin record and company settings. |
| Speech service update | End active calls and rerun the new release’s `install-server.sh` with the verified models. It restarts speech only. |
| Paperclip upgrade | Check whether upstream now provides compatible slots; otherwise rebase and test the patch for the new release before publishing board assets. |
| No controls in chat | Check plugin status, company/user/agent IDs, the feature switches, and the board patch. Refresh the board after replacing assets. |
| Controls appear but audio fails | Run **Test Configuration**. Check `systemctl status paperclip-native-voice.socket paperclip-native-voice.service`, the selected provider resources, mic permission, and tailnet UDP connectivity. |
| Roll back | Disable the plugin. If rolling back the host UI as well, restore **both** saved entry points to the server’s `ui-dist/` and refresh. |
