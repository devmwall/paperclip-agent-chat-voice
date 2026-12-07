# Paperclip Voice

Talk to an agent in **Paperclip Agent Chat**, right where you already type. Dictate an editable draft, have a hands-free conversation, or listen to a saved reply. Speaking and typing use the same agent, chat history, work mode, and approvals.

Speech recognition and playback run on your own host. The plugin does not record microphone audio or add another language model. Your agent still uses its configured provider.

## Install

**Supported host:** self-hosted Paperclip [`v2026.1202.0`](https://github.com/paperclipai/paperclip/tree/v2026.1202.0) on Linux with systemd, Node 24.23.0, Python 3.11, and an authenticated HTTPS board on Tailscale. This version of Paperclip needs two chat extension points supplied by the included UI patch.

**On a prepared board**, open **Settings → Instance → Plugins → Install Plugin** and enter [`paperclip-plugin-agent-chat-voice`](https://www.npmjs.com/package/paperclip-plugin-agent-chat-voice). The public package requires no npm token. From the Paperclip CLI, the equivalent is `paperclipai plugin install paperclip-plugin-agent-chat-voice`.

**On a new board**, use the package locally for the one-time host setup:

1. **Install the prebuilt npm package** on the Paperclip server. You do not need a checkout or a TypeScript build:

   ```bash
   sudo npm install --prefix /opt/paperclip-plugins --omit=dev --ignore-scripts \
     paperclip-plugin-agent-chat-voice@0.4.2
   export VOICE_PACKAGE=/opt/paperclip-plugins/node_modules/paperclip-plugin-agent-chat-voice
   ```

2. **First installation on this board?** Follow [Host setup](docs/host-setup.md) to authorize the board user and agents, start the local speech service, and add the chat controls to the board. The package includes the files for all three. Skip this step for a plugin-only update on a prepared host.

3. **Install by name in Paperclip** using **Install Plugin** or a Paperclip CLI signed in as an instance administrator and pointed at this board:

   ```bash
   paperclipai plugin install paperclip-plugin-agent-chat-voice --version 0.4.2
   ```

4. Open **Settings → Instance → Plugins → Paperclip Voice → Configure** and click **Test Configuration**. Then open an authorized agent’s chat. The microphone and headphones buttons appear above the composer.

## Use it

| I want to… | Control | What happens |
| --- | --- | --- |
| Speak instead of typing | **Dictate into message** | Speech goes into the draft. Edit it and press **Send** when ready. |
| Talk hands-free | **Start voice conversation** | Voice waits for **3 seconds of silence** before sending. Resume sooner and both parts stay in one message. The agent’s published reply plays automatically. |
| Hear a previous reply | **Read aloud** on the reply | Plays that message without opening the microphone. |
| Stop speaking or listening | **Mute**, **Interrupt audio**, or **End voice** | Mute the microphone, cut off playback, or close the call. Ending voice leaves accepted agent work and chat history intact. |

During calls and dictation, the microphone level meter responds to incoming sound before transcription. You can keep typing during a call. A spoken turn does not send an unsent typed draft or its attachments.

Read-aloud and automatic playback speak the text of a Markdown reply. For example, `**Read the [setup guide](https://example.org/guide)**` is spoken as “Read the setup guide.” Code is read without its backticks or fences. The saved message keeps its formatting.

## Configure it

- **Agents:** Checking **Enable voice for all agents** immediately updates every authorized agent’s row. Choose a shared voice or leave **Use individual voices** selected. Turn off an override to restore each agent’s choices. **Individual agent settings** is the last section; **Save Configuration** applies your edits.
- **Timing:** Set **Pause before auto-send (seconds)** from **0.5 to 10**, or turn auto-send off to collect speech in the draft. Dictation keeps its shorter feedback delay.
- **Features:** Dictation, continuous calls, auto-send, manual read-aloud, and automatic playback have independent switches.
- **Speech:** Choose Whisper or PocketSphinx for transcription, and Kokoro or eSpeak NG for playback. The supplied models and voices target English. **Test Configuration** checks the selected providers on the host.

## Updates and removal

For a plugin-only update, use Paperclip’s plugin upgrade command for registry installs. For a local-path install, disable Voice, install the new npm version into the **same npm prefix**, then re-enable it. No Paperclip restart or board rebuild is needed. If a release changes the speech service or if you upgrade Paperclip itself, see [host maintenance](docs/host-setup.md#maintenance).

Disable Voice to return immediately to typed chat. A regular (non-purge) uninstall retains company settings. Neither operation removes conversations or cancels agent work.

## Development

```bash
npm ci
npm test   # TypeScript, SDK harness, settings and reply-publication tests
npm pack  # Builds the installable release tarball
```

`bridge/` contains the plugin worker and UI; `server/` contains the private speech service. The board patch contributes generic chat slots. The native composer handles submission, and playback reads the saved assistant comment selected by the successful run. See [Testing](TESTING.md) for browser and microphone checks.

Maintainers: see [Publish through GitHub Actions](docs/npm-releases.md) for the first npm release and subsequent tagged releases.

[MIT license](LICENSE). The upstream license for Paperclip patch context is [included separately](deploy/patches/PAPERCLIP-LICENSE.txt). Downloaded speech models retain their upstream licenses.
