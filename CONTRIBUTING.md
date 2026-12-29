# Contributing to blivechat-say

## Install from source

Use Git and Node.js 24 or newer. For local playback, follow the [platform requirements](README.md#install-and-try-a-voice). If you only need the browser demo, skip to [Preview the static demo](#preview-the-static-demo).

Choose the parent directory before cloning.

- **macOS installer** · Start in the directory containing the `blivechat` folder. The installer keeps the plugin and speech library here.
- **Manual installation on macOS or Windows** · Start in the host’s `blivechat/data/plugins/` directory.
- **Development without a host** · Use any directory that can hold both repositories.

Clone the plugin and its speech library into the same parent directory. If you already have the plugin, clone only `voices` beside it. The plugin imports `../voices/src/index.js` directly.

```sh
git clone https://github.com/litomore-live/voices.git
git clone https://github.com/litomore-live/blivechat-say.git
cd blivechat-say
npm ci --prefix ../voices
npm ci
```

`npm ci` in the plugin runs the `prepare` script, which type-checks the frontend and builds the console in `ui/dist/`. Run the remaining commands from `blivechat-say` unless otherwise noted.

**Installing for a stream?** [Return to the voice test and setup guide](README.md#install-and-try-a-voice).

### Register a checkout for testing

On macOS, run `npm run install:plugin -- --dry-run` to preview the manifest before [registering the plugin](README.md#connect-to-blivechat). When run without `--dry-run`, the installer writes an enabled `plugin.json` in the host’s plugin directory. The manifest contains absolute paths to Node.js and the plugin entry point.

For manual registration, check that your installed files include the following.

```text
blivechat/data/plugins/
├── voices/
│   ├── package.json
│   ├── src/
│   └── node_modules/
└── blivechat-say/
    ├── plugin.json
    ├── package.json
    ├── package-lock.json
    ├── config.example.json
    ├── src/
    ├── ui/dist/
    └── node_modules/
```

Alternatively, on macOS you can symlink a development checkout into an unused plugin location. Keep `voices` beside the original checkout and substitute your actual paths.

```sh
ln -s /path/to/blivechat-say /path/to/blivechat/data/plugins/blivechat-say
```

## Develop the console

Run `npm run ui:dev` for Vite hot updates on macOS or Windows. This server uses the local settings API. To work alongside the plugin with separate settings, choose a spare port and initialize a separate configuration file.

```sh
npm run config:init -- --config /path/to/dev.json
npm run ui:dev -- --config /path/to/dev.json --port 3211
```

Run `npm run ui:build` to type-check and rebuild the console after frontend changes. Restart the plugin to use the updated build.

## Preview the static demo

For a demo-only checkout, clone just `blivechat-say` and run the following commands from its root. If you already installed the plugin dependencies, skip the first command.

```sh
npm ci --ignore-scripts
npm run demo:build
npm run demo:preview
```

Open the local URL printed by Vite. The demo uses relative asset URLs and hash links such as `#services`. Serve the contents of `ui/demo-dist/` over HTTP at the site root or a project subpath. The plugin uses a separate build in `ui/dist/`.

The demo uses sample data and simulates settings changes in memory. Check voice previews, language switching and reset on refresh. The [demo tests](test/demo.test.js) also check the sharing metadata and preview image in the built HTML.

## Run tests

Run the plugin and bridge tests from the repository root. The bridge tests use Python 3.12 in CI.

```sh
npm test
python3 -B -m unittest discover -s bridge -p 'test_*.py'
```

The connection tests exercise the HTTP/WebSocket handshake and message frames over in-memory streams, including authentication, initialization, binary JSON frames, heartbeats, disconnects, decoding and queue behavior. They run without a listening port or audible output. Verify Windows playback separately on a Windows machine.

On a supported host, validate the local configuration and try an audible sample. Replace the example path if you use a different configuration.

```sh
npm run check
npm start -- --config ~/.config/blivechat-say/config.json --test "Testing my voice settings."
```

The [Test workflow](.github/workflows/test.yml) runs both jobs on Ubuntu for pushes to `main`, pull requests and manual runs. The plugin job builds the settings UI and runs the Node.js tests on the latest stable Node.js release. See [maintenance](MAINTENANCE.md) for the pinned speech library revision.

## How a message becomes speech

1. A viewer sends a message in a Bilibili Live room. With server forwarding enabled, blivechat delivers the chat event to the plugin over a local WebSocket.
2. The Node.js plugin applies the room, event and user filters. It cleans the text, detects the languages of the display name and message, and formats the announcement. For example, when Alice sends `Hello!`, the English announcement is `Alice says, Hello!`.
3. A bounded queue prepares online speech in the background and plays the oldest ready announcement. It skips expired messages and consecutive duplicate chat messages from the same viewer.
4. The plugin selects a voice using the current settings and detected language. For system voices, the [speech library](https://github.com/litomore-live/voices) uses `say` or Swift with `AVSpeechSynthesizer` on macOS, and PowerShell with `SpeechSynthesizer` on Windows. The plugin sends text for online synthesis to the selected provider and plays the audio on the blivechat host. See [native-say](https://github.com/LitoMore/native-say) for details.

The plugin detects installed voices on startup and keeps the list in memory. The CLI and settings UI use the same shared names from `../voices/voice-names.json`. Unlisted voices keep their system names. You can use the plugin without generating any files in `voices`. To save an optional snapshot, run `npm run voices -- --export` in the `voices` checkout. This writes only `.build/voices.json`.

### Plugin connection

The client opens `ws://localhost:<BLC_PORT>/api/plugin/websocket` with the header `Authorization: Bearer <BLC_TOKEN>`, waits for `BLC_INIT`, then consumes JSON events and sends a heartbeat every 30 seconds. A disconnect or 35 seconds without a host message triggers a reconnect. The retry delay starts at one second and doubles up to ten seconds. A successful initialization resets the retry count. A revoked token or incompatible SDK ends the process. [blivechat plugin guide](https://github.com/xfgryujk/blivechat/wiki/插件系统) · [Python SDK message definitions](https://github.com/xfgryujk/blivechat/blob/dev/blcsdk/blcsdk/models.py)

### Bridge events

The [optional event bridge](docs/event-bridge.md) maps upstream events to these plugin commands.

| Upstream event | Announcement | Plugin command |
| --- | --- | --- |
| Web `INTERACT_WORD_V2`, `msg_type=1` | Room entry | `BLIVECHAT_SAY_ENTER` |
| Open Platform `LIVE_OPEN_PLATFORM_LIVE_ROOM_ENTER` | Room entry | `BLIVECHAT_SAY_ENTER` |
| Web `INTERACT_WORD_V2`, `msg_type=2` | Follow | `BLIVECHAT_SAY_FOLLOW` |
| Open Platform `OPEN_LIVEROOM_INTERACT_WORD` | Follow | `BLIVECHAT_SAY_FOLLOW` |
| Web `INTERACT_WORD_V2`, `msg_type=3` | Share | `BLIVECHAT_SAY_SHARE` |
| Web `LIKE_INFO_V3_CLICK` | Like | `BLIVECHAT_SAY_LIKE` |
| Open Platform `LIVE_OPEN_PLATFORM_LIKE` | Like | `BLIVECHAT_SAY_LIKE` |
