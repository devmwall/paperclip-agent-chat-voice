# Paperclip Voice

Dictate a draft, talk to the selected agent, or listen to a reply inside Paperclip Agent Chat. Spoken and typed turns use the same composer, thread, work mode, permissions, and approvals. Speech recognition and synthesis run on your host. The agent continues to use its configured provider.

## Using voice

| Control | What it does |
| --- | --- |
| **Dictate into message** | Appends speech to the editable draft. Nothing is sent until you press **Send**. |
| **Start voice conversation** | Sends completed utterances after a pause and reads the published reply aloud. You can still type during a call. |
| **Read aloud** | Plays a saved assistant reply without requesting microphone access. |
| **Mute**, **Interrupt audio**, **End voice** | Mute capture, stop playback, or disconnect media. An accepted agent run continues if you end the call. |

In **Settings → Instance → Plugins → Paperclip Voice → Configure**, the company can switch dictation, conversation, auto-send, manual playback, and automatic playback independently. **Enable voice for all agents** applies to the authorized roster. Leave the shared voice selectors on **Use individual voices** to keep each agent’s voice. **Test Configuration** checks that the selected local providers are available.

## Install on a self-hosted board

This release targets [Paperclip `v2026.1202.0`](https://github.com/paperclipai/paperclip/tree/v2026.1202.0), Node 24.23.0, Corepack with pnpm 9.15.4, and Python 3.11 (tested with 3.11.15). The included deployment uses Linux, systemd, a Paperclip service account named `paperclip`, and a private HTTPS board on Tailscale. Browser clients need UDP connectivity to the host’s tailnet address for media. The Python installation must be accessible to the service with `ProtectHome=true`; use `PYTHON311=/absolute/path/to/python3.11` if needed. Install `/usr/bin/espeak-ng` for the alternate synthesis provider.

1. **Set the access policy.** Copy `deploy/access.example.json` to a local `access.json`. Replace the placeholders with the board user ID, company UUID, and agent UUIDs from your installation. `agents` maps IDs to display names and default Kokoro voices (`af_heart`, `af_bella`, `am_adam`, or `am_michael`). `nativeAgents` lists the IDs authorized for Agent Chat voice. The worker requires the matching signed-in board user and company; the all-agent setting cannot expand this list. The example is for one board user in one company.

   ```bash
   # First installation: use your edited policy. On upgrades, keep the installed one.
   sudo install -d /etc/paperclip-voice
   sudo install -m 644 access.json /etc/paperclip-voice/access.json
   ```

2. **Build and install the local components** from the root of this repository:

   ```bash
   bash deploy/install-bridge.sh
   bash deploy/fetch-models.sh ./models
   bash deploy/install-server.sh ./models
   ```

   The bridge build uses the installed policy to generate the settings roster. Rebuild after changing the roster. The model download is verified against `deploy/models.sha256`; the service uses local Whisper and Kokoro by default, with PocketSphinx and eSpeak NG alternatives. The worker and speech service communicate over a private Unix socket. The speech service needs no Paperclip credential.

3. **Build the board extension points.** The pinned SDK does not expose native composer access. A small [UI patch](deploy/patches/v2026.1202.0-agent-chat.patch) adds generic toolbar and comment slots; the voice controls themselves are plugin-owned. Use an upstream checkout containing the exact tag and a staging directory that does not yet exist:

   ```bash
   bash deploy/build-native-ui.sh /path/to/paperclip /path/to/new-board-build
   ```

   If your board already has other UI customizations, integrate them in your build before publishing; this script starts from the upstream tag. The upstream license for patch context is in [deploy/patches/PAPERCLIP-LICENSE.txt](deploy/patches/PAPERCLIP-LICENSE.txt).

4. **Install and enable the plugin** from a local path in Paperclip’s plugin manager: `/opt/paperclip-voice/bridge`. Its stable key is `asbilled.session-bridge`. For an existing installation, disable the plugin before replacing its files and re-enable it afterwards. To preview the staged board in a test browser, see [TESTING.md](TESTING.md). Publish the tested board assets:

   ```bash
   bash deploy/publish-board-ui.sh /path/to/new-board-build/ui/dist
   ```

   Set `PAPERCLIP_SERVER_DIR` if the installed `@paperclipai/server` package is somewhere other than `/opt/paperclip/app/node_modules/@paperclipai/server`. The script retains previous hashed assets and prints the backup directory for `index.html` and `sw.js`.

## Operation and upgrades

The plugin submits through the native composer using a `clientRequestId`. Automatic playback matches the submitted comment to its successful run and reads the assistant comment identified by that run’s presentation decision. It does not speak logs or intermediate output. Audio travels via encrypted WebRTC with no STUN/TURN service; the speech service does not save microphone recordings. Submitted text remains in the normal Paperclip conversation.

Disable the plugin for immediate rollback to typed chat. A regular, non-purge uninstall retains company settings for reinstall. Disabling, uninstalling, or ending a call releases media without deleting conversations or cancelling accepted work. To roll back the board assets too, restore both backed-up entry points to the server package’s `ui-dist/` and refresh.

On a Paperclip upgrade, check whether upstream now exposes suitable chat slots. Otherwise rebase the patch against the exact new tag and update the version guards before rebuilding and running the tests.
