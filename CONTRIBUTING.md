# Contributing to blivechat-say

For desktop work, [run MyGo in development](#run-mygo-in-development) or [build the standalone app](#build-the-mygo-desktop-preview). For plugin work, [install from source](#install-from-source) with a sibling `voices` checkout. You can also [preview the static demo](#preview-the-static-demo).

## Run MyGo in development

On an Apple Silicon Mac, install Xcode Command Line Tools, Go 1.27.5 or newer, Python 3.12 or newer, uv and Node.js 24 or newer with npm. From the repository root, run `npm ci --ignore-scripts` once for a new checkout. Choose one mode per session. Press Ctrl+C to stop it before switching modes.

| Command | Console | Where edits go |
| --- | --- | --- |
| `npm run desktop:dev` | Local build on 3218 | Persistent development profile in `desktop/.cache/dev/profile/` |
| `npm run desktop:dev -- --clone-profile` | Local build on 3218 | A temporary copy of the plugin profile |
| `npm run desktop:dev -- --attach` | Existing service on 3210 | **Live plugin settings** |

**Test local UI changes with real data.** Use `--clone-profile` to copy the plugin’s `config.json`, viewer and audio settings database, and activity history. The source defaults to `~/.config/blivechat-say/config.json` and respects `XDG_CONFIG_HOME`. To select a different file, run the following.

```sh
BLIVECHAT_SAY_CONFIG=/path/to/config.json npm run desktop:dev -- --clone-profile
```

The launcher takes an online SQLite backup of each available database, including committed WAL transactions. It enables the copied console on 3218 and disables automatic browser launch. The temporary copy survives MyGo rebuilds and is deleted when the development session exits normally. Use **数据目录** to inspect it during the session. The original profile stays untouched. Cloud requests still use the credentials available to your shell and can consume credits. Avoid connecting both instances to the same stream.

**Manage the live plugin.** Use `--attach` to open the native console directly. It checks for the existing service at [127.0.0.1:3210](http://127.0.0.1:3210) and shows the connection status in the toolbar. If the service goes offline, the console keeps unsaved edits and retries automatically. Choose **立即重试** to check again right away. The service retains its credentials. Attach mode skips the web build and starts no additional speech or chat services. Changes and previews affect the running service immediately. Start or stop the service and manage rooms in the original host. Quitting the desktop app leaves the host running.

**Develop the local services.** The default and clone modes share ports 3218 and 12458 with the packaged app. Quit that app first. The first local run downloads the pinned sources and prepares a Python environment. Subsequent launches reuse the cache. MyGo watches Go files and the embedded artwork in `desktop/assets/`. Saving changes restarts the app and disconnects locally managed rooms. After changes to `ui/`, the backend, or either upstream project, stop and rerun the command.

**Edit the native UI.** The room window in [launcher.go](desktop/launcher.go) and the six console pages in [console.go](desktop/console.go) use MyGo’s GPU-rendered controls. Both windows have custom draggable headers and traffic lights. [design.go](desktop/design.go) implements the [LitoMore Live UI design guide](https://github.com/litomore-live/ui/blob/d2f930118f4a260733e5567816dcaccea6403b84/DESIGN.md). The gallery SVGs include their own license notices. Keep the top navigation icons in `desktop/assets/nav-*.svg` aligned with [the web icons](ui/src/pixels.tsx). You do not need a checkout of the gallery.

The React interface in `ui/` remains available through **Open in browser** and OBS. Both interfaces share the plugin’s loopback API. Keep [the Go client](desktop/api.go), [the browser client](ui/src/settings.ts) and [the API handlers](src/ui-api.js) in sync when changing settings, revision checks or previews. Run `(cd desktop && go test ./...)` for the native interaction and payload tests.

To test local upstream changes in either local mode, follow the [local checkout instructions](#use-local-voices-or-blivechat-changes) and pass either or both paths.

```sh
npm run desktop:dev -- --voices ../voices --blivechat ../blivechat
```

## Build the MyGo desktop preview

The preview targets **Apple Silicon Macs**. Install Xcode Command Line Tools, Git, Go 1.27.5 or newer, Python 3.12 or newer, uv and Node.js 24 or newer with npm. The first build needs internet access.

Only this repository is required for a standard build. If you already have a checkout, start at `npm ci` in its root.

```sh
git clone https://github.com/litomore-live/blivechat-say.git
cd blivechat-say
npm ci --ignore-scripts
python3 desktop/build.py
open "desktop/dist/LitoMore Live.app"
```

[The builder](desktop/build.py) downloads and checks the SHA-256 digests of [Voices at f775e87](https://github.com/litomore-live/voices/tree/f775e87c33461fd8baa9c179f76af30afeb09d30), [BLiveChat at 848409d](https://github.com/xfgryujk/blivechat/tree/848409df78d2cca65d3cc8ffe938eb6b6f261b76), Node.js 24.24.0 and CPython 3.12.16. It caches downloads and upstream sources in `~/Library/Caches/live.litomore.blivechat-say/`. Update the revision and digest together when changing a pin.

The development and standalone apps share the macOS icon in [`desktop/icons/Live.icns`](desktop/icons/Live.icns). The build compiles the native windows, the plugin and BLiveChat web interfaces, and the Swift helpers, then packages the services and runtimes inside the app. Running `go run .` alone skips those resources. Quit the app from the menu bar before rebuilding. The app is ad hoc signed for local testing and has no Apple notarization.

### Use local Voices or BLiveChat changes

Pass either flag independently. Paths resolve from the working directory. For example, with all three repositories side by side, run the following from `blivechat-say`. Skip any clones you already have.

```sh
git clone https://github.com/litomore-live/voices.git ../voices
git clone https://github.com/xfgryujk/blivechat.git ../blivechat
(cd ../blivechat/frontend && npm install && npm run build)
python3 desktop/build.py --voices ../voices --blivechat ../blivechat
```

The builder copies local sources, including uncommitted edits. It uses the host’s `uv.lock` and requires an existing `frontend/dist/index.html` for a local host. Rebuild that frontend after editing it. The packaged Voices copy uses [the desktop helper](desktop/helper.js) and does not need `../voices/node_modules`. Rebuild the app to pick up source changes.

### Run and test the app

Opening the app starts its own BLiveChat and speech services. You can open the speech console before connecting to a room. Choose a room number or identity code, then connect. No PM2 setup is required.

Use the room window or the menu bar to control the services.

- **断开当前房间** disconnects the room and keeps both services running.
- **停止服务** disconnects the room and stops both services. The app stays open.
- **启动服务** starts both services again. An open console reconnects automatically. Connect to a room again when ready.

Drag the title bar to move the room window. Red hides it, yellow minimizes it and green toggles zoom. Use the menu bar to reopen the window or quit the app and its services. Avoid connecting the desktop app and an existing plugin to the same stream, which can cause duplicate speech.

| Default | Desktop preview | Standalone plugin |
| --- | --- | --- |
| Speech console | [127.0.0.1:3218](http://127.0.0.1:3218) | [127.0.0.1:3210](http://127.0.0.1:3210) |
| BLiveChat | [127.0.0.1:12458](http://127.0.0.1:12458) | [127.0.0.1:12450](http://127.0.0.1:12450) on the existing host |
| Speech settings | `~/Library/Application Support/LitoMore Live/speech.json` | `~/.config/blivechat-say/config.json` or the configured path |

Use **数据目录** to inspect the desktop profile, activity database and `desktop.log`. The desktop app starts with separate settings. For cloud speech, supply provider credentials in the app process environment. The bundled Swift helper supports system voices without developer tools. Some Siri voices may only appear when the Swift interpreter is available.

After building, run the desktop checks from the repository root. The Python tests use the bundled host with a simulated live connection.

```sh
(cd desktop && go test ./... && python3 -B -m unittest test_dev)
"desktop/dist/LitoMore Live.app/Contents/Resources/python/bin/python3.12" -I -B desktop/test_host.py
```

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
