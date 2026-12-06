# Testing Paperclip Voice

## Plugin checks (no board or microphone required)

Use Node 24.23.0. From the repository root:

```bash
npm ci
VOICE_ACCESS_FILE="$PWD/deploy/access.example.json" npm test
```

This builds the worker, manifest, and UI; typechecks the worker and React components; and runs the SDK harness and reply-publication tests. The fixture is read when the tests load the manifest, not during the build. `npm pack` never needs a roster.

## Browser checks (test board required)

Use a test board with the plugin installed and a test agent listed in the access policy. The conversation tests send real turns. The lifecycle test also disables, uninstalls, and reinstalls the plugin on that board, affecting other active calls.

```bash
(cd tests && npm ci)
export TEST_BOARD_URL=https://board.example.test/COMPANY_PREFIX
export VOICE_ACCESS_FILE=/path/to/access.json
export TEST_AGENT_ID=your-authorized-agent-uuid
export BOARD_LOGIN=/path/outside/the/repository/login.json
export CHROME=/path/to/chromium
```

`TEST_BOARD_URL` is the board’s HTTPS origin plus the company prefix from the chat URL. `BOARD_LOGIN` is a protected JSON file with `email` and `password` for the test board user. Use a Chromium binary compatible with the pinned `playwright-core`.

| Command | Check |
| --- | --- |
| `node tests/panel-layout.mjs` | Checks viewport containment and clickable mute/end controls at desktop and two small screen sizes. No microphone or agent run. |
| `node tests/settings-form.mjs` | Checks immediate all-agent overrides, section order, and restoration after a browser-local save and reload. |
| `TEST_WORD=banana node tests/native-browser.mjs` | Sends one synthetic spoken turn and verifies the submitted comment, final response, and non-silent playback. Requires `TEST_WAV`. |
| `FULL=1 TYPE_IN_CALL=1 MOBILE=1 TEST_WORD=copper node tests/native-browser.mjs` | Tests editable dictation, continuity from a typed turn, playback, interruption, and ending a call. Use the follow-up phrase below. |
| `node tests/plugin-lifecycle.mjs` | Exercises disable/enable, company switches, uninstall/reinstall, and typed chat. Requires the “banana” WAV, a plugin administrator, and `VOICE_PLUGIN_DIR` set to the absolute installed package directory on the test host. |
| `node tests/speech-outage.mjs` | With the speech socket **and** service already stopped on the test board, verifies that typed chat still works. Restore both after testing. |

Generate a fake Chromium microphone (no recording needed):

```bash
audio_dir=$(mktemp -d)
espeak-ng -s 144 -w "$audio_dir/phrase.wav" 'Please say the word banana. Do no other work.'
ffmpeg -loglevel error -i "$audio_dir/phrase.wav" -af 'adelay=7500:all=1,apad=pad_dur=140' \
  -ar 48000 -ac 1 "$audio_dir/mic.wav"
export TEST_WAV="$audio_dir/mic.wav"
```

For the full continuity case, generate the WAV with “What was my verification word? Reply with only the word. Do no other work.” Set `STAGE_UI=/absolute/path/to/ui/dist` for `native-browser.mjs` to load candidate board assets in the test browser while using the real authenticated board API.
