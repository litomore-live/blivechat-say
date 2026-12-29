# blivechat-say

![Alice sends “Hello!” in Bilibili Live. The plugin queues the message and selects a voice. A macOS or Windows system voice, Microsoft Edge TTS, or Fish Audio S3 Pro Free synthesizes “Alice says, Hello!” The host plays the audio.](docs/cover.svg)

`blivechat-say` reads Bilibili Live chat aloud on the computer running the [blivechat](https://github.com/xfgryujk/blivechat) backend. Choose installed system voices, Edge TTS, Fish Audio S3 Pro Free or one of the [cloud speech services](#choose-a-speech-service). If the backend runs on a remote server or in a container, audio output belongs to that host.

## How a message becomes speech

1. A viewer sends a message in a Bilibili Live room. With server forwarding enabled, blivechat delivers the chat event to the plugin over a local WebSocket.
2. The Node.js plugin applies the room, event and user filters. It cleans the text, detects the languages of the display name and message, and formats the announcement. For example, when Alice sends `Hello!`, the English announcement is `Alice says, Hello!`.
3. A bounded queue prepares online speech in the background and plays the oldest ready announcement. It skips expired messages and consecutive duplicate chat messages from the same viewer.
4. The plugin selects a voice using the current settings and detected language. For system voices, LitoMove Live Voices uses `say` or Swift with `AVSpeechSynthesizer` on macOS, and PowerShell with `SpeechSynthesizer` on Windows. The plugin sends text for online synthesis to the selected provider and plays the audio on the blivechat host. [LitoMove Live Voices](https://github.com/litomore-live/voices) · [native-say](https://github.com/LitoMore/native-say)

## Try the static console demo

Explore all six console pages with sample viewers, voices and activity. Change a viewer's voice, try a custom reading in **Voices**, or filter **Activity log** by **System**. The demo shows the text that would be read aloud. It runs entirely in the browser, with no plugin, speech library or API credentials required. Saves last until you refresh the page.

From the repository root with Node.js 24 or newer, run the following commands.

```sh
npm ci --ignore-scripts
npm run demo:build
npm run demo:preview
```

Open the local URL printed by Vite. The demo uses relative asset URLs and hash links such as `#services`. Serve the contents of `ui/demo-dist/` over HTTP at the site root or a project subpath. The plugin uses a separate build in `ui/dist/`.

To publish on [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages), choose **Settings → Pages → Source → GitHub Actions**. Run **Actions → Publish console demo → Run workflow** on the desired branch. Only that manual workflow publishes the demo.

## Install and try a voice

You need macOS or Windows, system voices for the languages you want to hear, and a version of blivechat that supports plugin SDK 1.x. LitoMove Live Voices requires Node.js 24 or later. On macOS, install the Xcode Command Line Tools for the Swift helper.

Clone the plugin and its speech library into the same parent directory. If you already have the plugin, clone only `voices` beside it. The plugin imports `../voices/src/index.js` directly.

```sh
git clone https://github.com/litomore-live/voices.git
git clone https://github.com/litomore-live/blivechat-say.git
cd blivechat-say
npm ci --prefix ../voices
npm ci
npm run config:init
npm run voices
npm start -- --test "Hello from the live room."
```

The last command plays a local sample using the default speech settings. You can try it before connecting a room. To choose a voice, copy its full `name` or `identifier` from `npm run voices` into `default.voice` in your configuration. Leave it empty to use the system default. On macOS, you can download additional voices in the speech options under Accessibility in System Settings.

The plugin detects installed voices on startup and keeps the list in memory. The CLI and settings UI use the same shared names from `../voices/voice-names.json`. Unlisted voices keep their system names. You can use the plugin without generating any files in `voices`. To save an optional snapshot, run `npm run voices -- --export` in the `voices` checkout. This writes only `.build/voices.json`.

For Microsoft Edge voices, install the optional dependency in the sibling checkout using the [Edge TTS setup instructions](https://github.com/litomore-live/voices/blob/main/CONTRIBUTING.md#edge-online-voices). Run `npm run voices -- --edge` and copy an ID such as `edge:zh-CN-XiaoxiaoNeural` into `default.voice` or a viewer’s `users` entry. The plugin loads the online directory when a configured voice uses Edge. Text selected for Edge synthesis is sent to Microsoft.

### Proxy settings

The plugin and standalone settings UI use `HTTPS_PROXY` or `HTTP_PROXY` for outgoing fetch requests, including Fish Audio synthesis and voice lookups. Set these variables in the environment that starts blivechat or the UI. Use `NO_PROXY` to bypass specific hosts. Localhost connections stay direct.

If neither proxy is set, macOS uses the static HTTP and HTTPS proxies in System Settings. A rule-based proxy such as Surge can still choose a direct connection. To disable automatic proxy selection for the plugin, set `NODE_USE_ENV_PROXY=0`. Restart the plugin or standalone UI after changing proxy settings.

### Choose a speech service

Open [Services](http://127.0.0.1:3210/#services) in the local console. System voices work offline. Edge TTS needs the optional Edge helper and an internet connection. Neither requires an API key.

For cloud services, set the environment variables listed below in the process that starts blivechat and any separate console, then restart those processes. The console checks whether the variables are present. It never sends their values to the browser. Enter only public voice IDs in the voice fields.

| Service | Environment variables | Example voice |
| --- | --- | --- |
| [Fish Audio](https://docs.fish.audio/developer-guide/models-pricing/pricing-and-rate-limits) | `FISH_AUDIO_S3_PRO_FREE_API_KEY` | `fish:default` |
| [Google Cloud TTS](https://docs.cloud.google.com/text-to-speech/docs/reference/rest/v1/text/synthesize) | `GOOGLE_TTS_API_KEY` | `google:cmn-CN-Standard-A` |
| [Azure Speech](https://learn.microsoft.com/azure/ai-services/speech-service/rest-text-to-speech) | `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION` (e.g. `eastasia`) | `azure:zh-CN-XiaoxiaoNeural` |
| [ElevenLabs Flash v2.5](https://elevenlabs.io/docs/api-reference/text-to-speech/convert) | `ELEVENLABS_API_KEY` | `elevenlabs:6WwXjDDEMyNmFG95zycZ` |
| [iFLYTEK online TTS](https://www.xfyun.cn/doc/tts/online_tts/API.html) | `XFYUN_APP_ID`, `XFYUN_API_PASSWORD` (APIPassword) | `xfyun:xiaoyan` |
| [Volcengine Seed TTS 2.0](https://docs.volcengine.com/docs/doubao-voice/http-chunked-sse-unidirectional-streaming-v3?lang=zh) | `VOLC_TTS_API_KEY` (new console) | `volc:zh_female_vv_uranus_bigtts` |
| [Tencent Cloud TextToVoice](https://cloud.tencent.com/document/product/1073/37995) | `TENCENTCLOUD_SECRET_ID`, `TENCENTCLOUD_SECRET_KEY` | `tencent:101001` |
| [Alibaba Cloud NLS](https://help.aliyun.com/zh/isi/user-guide/restful-api-3) | `ALIYUN_NLS_APP_KEY`, `ALIYUN_NLS_TOKEN` (Shanghai, renew when expired) | `aliyun:xiaoyun` |
| [MiniMax China](https://platform.minimax.cn/docs/api-reference/speech-t2a-http) | `MINIMAX_API_KEY` | `minimax:male-qn-qingse` |

The eight services below Fish Audio in the table start disabled. Choose a service, enable it and save. Pick a preset or enter a custom voice ID without the provider prefix. Preview it, set it as the default or assign it under **Viewers**, then save your changes. They use the provider's default speaking rate.

Under **Preview** → **Manage custom voice IDs**, enter a voice ID and an optional display name. You can paste the ID with or without its service prefix. Choose **Preview by ID** to try it with the current preview text before adding it. Choose **Add voice**, then **Save settings** to keep it. Selecting a saved entry changes the preview voice. Removing it leaves existing assignments intact. System voices and Edge use their own voice directories.

Under **Synthesis and queue limits**, **Synthesis timeout** applies to a single request for the selected online service. Fish Audio defaults to 60 seconds. Edge and the eight other providers default to 30 seconds each. Previews use edits immediately. Save settings to apply them to new live announcements.

**Queue wait for all voices** is shared across all services and matches **Events** → **Speech queue** → **Maximum wait**. It includes synthesis and waiting for earlier audio to finish. Previews skip this queue. If synthesis can take 40 seconds, try a 60-second service timeout and a 75-second queue wait.

Each service has its own `/voice` switch for viewers and the broadcaster. Chat selection starts off for all nine services that need credentials. System voices and Microsoft Edge keep their existing default of allowing chat selection. Turning off chat selection leaves current assignments, previews and console controls available.

Turning a service off preserves assignments and routes speech to the global voice or the system default. Missing credentials trigger local system speech for live announcements. Invalid credentials, expired tokens and provider errors appear in the activity log. The preview estimate counts the sample before readings and length limits. It does not check your balance or enforce a free tier. Online speech sends the announcement to the selected provider and can incur charges, including previews. Check trial eligibility, billing and broadcast rights before going live.

### Use Fish Audio S3 Pro Free

Set `FISH_AUDIO_S3_PRO_FREE_API_KEY` in the environment of the process that starts blivechat or the local settings UI. Run `npm run voices -- --fish` to see the built-in Fish Audio voice. Set `default.voice` or a viewer's `voice` to `fish:default`, or use `fish:<model-id>` with the Model ID copied from a Fish Audio voice. You can choose either option in the settings UI. After saving, run `npm start -- --test "你好，欢迎来到直播间！"` to hear the configured default. [Fish Audio Quick Start](https://docs.fish.audio/developer-guide/getting-started/quickstart)

Under **Services** → **Fish Audio**, turn off **Enable Fish Audio** to route Fish Audio announcements and viewer previews to the global default voice. If the default also uses Fish Audio, the system default takes over. The switch saves immediately and leaves other edits unsaved. Announcements already playing finish normally. Queued Fish Audio messages switch to the fallback voice, including those still being synthesized. Turn Fish Audio back on to resume using the saved assignments.

Open **Manage custom voice IDs** and paste a 32-digit hexadecimal Model ID. While Fish Audio is off, previews, online name lookups and Fish Audio selections via `/voice` are disabled.

To reuse a voice, choose **Get name** to fill in its Fish Audio title or enter a display name yourself, then choose **Add voice**. Saved voices appear in the default and viewer voice pickers. Existing assignments keep their Model IDs and appear as custom voices after removal from the library. [Fish Audio Get Model API](https://docs.fish.audio/api-reference/endpoint/model/get-model)

Text selected for Fish Audio synthesis is sent to Fish Audio under the free model's fair-use limits. Fish Audio uses the same selected voice across languages, and its rate is limited to 0.5–2×. The API key stays in the process environment. [Fish Audio TTS API reference](https://docs.fish.audio/api-reference/endpoint/openapi-v1/text-to-speech)

On macOS, use **Playback volume** in **Voices** to balance the playback levels of system voices, Edge TTS and Fish Audio. Each source accepts a multiplier from 0 to 2. Use 1 for the original level and 0 to mute the source. The preview uses your current edits.

Choose **Save settings** once to save all pending changes across tabs, including the voice library and playback volume. The plugin stores the library and per-source playback multipliers in the SQLite database beside `config.json`. The first plugin startup after upgrading imports any existing `fishAudioVoices` and `default.playbackGains` values from JSON and backs up the file before removing the migrated fields.

### Open the local settings UI

When blivechat starts the plugin, open [localhost:3210](http://localhost:3210) or [127.0.0.1:3210](http://127.0.0.1:3210) in your browser or add either address as a custom browser dock in OBS. Both addresses share the same settings and activity log. The console listens only on `127.0.0.1`, stays available while the plugin reconnects and closes when the plugin exits. Set `ui.openBrowser` to `true` in `config.json` to open a browser tab on startup.

The console opens in English by default. Use the language menu in the toolbar to switch to Simplified Chinese. Your browser remembers the choice. Changing the interface language leaves voice selection and spoken announcements unchanged.

You can pick and preview a voice, toggle announcements, and edit readings or viewer rules before starting blivechat. The preview plays on the computer running the console and uses your current edits. Choose **Load Edge voices** after setting up the optional Edge TTS environment.

The built-in console uses the plugin's configuration file. To edit settings while the plugin is off, run `npm run ui`. This also works with `ui.enabled` set to `false`. For a custom configuration, set `BLIVECHAT_SAY_CONFIG` or run `npm run ui -- --config /path/to/config.json`. Add `--port 3211` to override the configured port for this session.

`npm ci` builds the console in `ui/dist`. If you update the frontend in an existing checkout, run `npm run ui:build` and restart the plugin. If the files are missing or the port is busy, the plugin logs a warning and keeps reading chat.

The **Viewers** page combines individual rules, live voice choices and ignored names. Search by original display name, spoken name or voice. Use the arrow keys and Enter to select a result. The viewer’s current voice and daily usage update while the page is open.

The viewer list and details use the Bilibili avatar received for an exact display name. Click an avatar with an external-link icon to open that viewer’s profile in a new tab. Click the name to edit settings. If the plugin has only an Open ID, expand **Bilibili profile**, paste the public UID or profile URL and save. Clear the field to use the detected UID again. The running plugin can also ask blivechat for a manually linked account’s avatar. The pixel icon remains when no image is available.

The plugin stores avatar URLs and public UIDs in the local history database, including for viewers without rules. It caches incoming avatars when displayed. It does not automatically add these viewers to your settings. Restart the bridge to pick up avatars from entries, follows, shares and likes. Existing logs without avatar data cannot supply past images.

Choose a voice under **Personal voice** and click **Save settings**. With **Lock voice** off, the viewer can still use `/voice`. Changes you make in the console leave the viewer’s daily allowance untouched.

Turn on **Lock voice** to block both viewer and broadcaster voice commands. Turning it off keeps the selected voice. Choose **Use default voice** to clear the personal choice and use the room default. The lock leaves [language selection](#languages-and-voice-selection) unchanged.

Choose **Ignored** to review ignored viewers. You can ignore all announcements or just arrivals in the viewer’s settings. To edit several viewers, switch between names, review **Unsaved** and choose **Save settings** once. Use **Voice rules** for the room-wide daily limit and broadcaster controls.

To balance one viewer’s volume, select their original display name under **Viewers** and edit **Volume multiplier**. For example, enter `0.8` to lower their volume or `1.2` to raise it. Use **Preview viewer volume** to preview the edit with their selected voice, then choose **Save settings**. The multiplier follows the viewer when they change voices or providers.

On macOS, the plugin multiplies the viewer’s setting by the playback level of each voice source. For example, a Fish Audio level of `1.5` and a viewer multiplier of `0.8` give that viewer a final gain of `1.2`. On Windows, it multiplies the default volume (100 when unset) by the viewer’s setting and rounds to a whole number up to 100.

Use `npm run ui:dev` for Vite hot updates and `npm run ui:build` to type-check and build the frontend.

### Activity log

Open [Activity log](http://127.0.0.1:3210/#history) to review messages, gifts, other room events and plugin connection or playback failures. Select **Chat only** for regular text messages. Combine an event type with a nickname or message search and a local time range. The end time includes the entire selected minute. The newest page refreshes every three seconds while you are at the top and no end time is set. Each page holds up to 50 entries.

Select **System** to see why a live announcement failed. Service synthesis timeouts and queue wait timeouts show which limit was reached, in seconds. Search by viewer, original message or error reason. For events without a message, the log shows the announcement text. Older failure entries have no details.

Recording starts when the updated plugin connects to blivechat. The plugin saves original messages for rooms selected by `roomIds`, including repeated messages, voice commands and messages muted by speech settings. It excludes mirrored and plugin-generated messages. Opening the standalone console lets you read existing history while the plugin is offline. Earlier messages that were never recorded cannot be recovered.

History stays on this computer in a separate SQLite file beside the active configuration, for example `config.history.sqlite3` for `config.json`. It persists across restarts with no automatic expiry. Keep the file private. To remove the history, close the plugin and standalone console, then delete only the history database and its associated `-wal` and `-shm` files if present.

## Connect to blivechat

### Register a local checkout on macOS

If `blivechat`, `voices` and `blivechat-say` share a parent directory, run this from `blivechat-say`:

```sh
npm run install:plugin
```

The installer writes an enabled `plugin.json` in the host’s plugin directory with absolute paths to Node.js and the plugin entry point. The source and dependencies stay in your checkout. To select a different host directory, run `npm run install:plugin -- --blivechat /path/to/blivechat`. Append `--dry-run` to the installer arguments to preview the manifest.

### Register manually on macOS or Windows

Place both repositories under the host’s plugin directory and run `npm ci` inside each one.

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

For development on macOS, you can also register a checkout with a symbolic link. Keep `voices` beside the original checkout and substitute your actual paths.

```sh
ln -s /path/to/blivechat-say /path/to/blivechat/data/plugins/blivechat-say
```

### Enable room forwarding

1. Restart blivechat so it discovers the plugin.
2. In the plugin manager, enable **Native Speech**. The manual installation starts disabled. The macOS installer enables it during registration.
3. In the room settings, turn on **Relay messages through the server**, connect to the room and send a chat message.

If the host cannot find `node`, locate it with `command -v node` on macOS or `where.exe node` on Windows. Set the `run` field in the registered `plugin.json` to use that absolute path. For example, a Homebrew installation might use this field:

```json
"run": "\"/opt/homebrew/bin/node\" src/index.js"
```

For a live connection, blivechat starts the plugin and supplies `BLC_PORT` and `BLC_TOKEN`. Use `--test` for standalone playback.

If the plugin loses its connection after sleep, it clears pending speech and reconnects automatically. New messages are read once the connection is ready. If chat is visible but speech stays silent after all eight retries, disable **Native Speech** in the plugin manager, wait at least three seconds, then enable it again.

## Configuration

The default file is `~/.config/blivechat-say/config.json`. On Windows, look under `.config\blivechat-say\config.json` in your user profile. If `XDG_CONFIG_HOME` is an absolute path, the plugin uses `$XDG_CONFIG_HOME/blivechat-say/config.json`.

You can set only the fields you want to override. The plugin fills in the rest from the [default configuration](config.example.json). This example lowers the volume for 小明, mutes 小李, disables like announcements and enables paid gifts. Replace the example voice names with installed names from `npm run voices`.

```json
{
  "default": {
    "voice": "Panpan (Premium)",
    "rate": null,
    "audioDevice": "",
    "volume": null
  },
  "users": {
    "小明": {"voice": "Tingting (Chinese (China mainland))", "playbackGain": 0.8},
    "小红": {"voice": "Meijia (Chinese (Taiwan))"}
  },
  "ignoredUsers": ["小李"],
  "ignoredEnterUsers": ["小明", "小红"],
  "events": {
    "like": false,
    "paidGift": true
  }
}
```

| Field | Default | Behavior |
| --- | --- | --- |
| `default.voice` | `""` | System, Edge or cloud voice identifier, or an installed voice name. An empty string uses the system default. |
| `default.rate` | `null` | System speaking rate. On macOS, specify a positive integer in words per minute. On Windows, use an integer from −10 to 10. |
| `default.audioDevice` | `""` | macOS output device ID or name. An empty string uses the default device. List devices with `say --audio-device '?'`. |
| `default.volume` | `null` | Windows volume from 0 to 100. On macOS, adjust the system volume. |
| `default.replacements` | `{}` | Literal text replacements for chat and Super Chat message bodies. |
| `default.dailyVoiceChangeLimit` | `3` | Number of voice changes each viewer can make per local calendar day. Set to zero to disable changes. |
| `users` | `{}` | Per-viewer preferences keyed by exact display name. Each entry can set `voice`, `playbackGain`, `spokenName`, `chatBodyOnly`, `replacements` and `dailyVoiceChangeLimit`. |
| `users[displayName].bilibiliUid` | Unset | Optional public Bilibili UID as a string. Overrides the detected profile link. |
| `users[displayName].playbackGain` | `1` | Multiplier from 0 to 2 for all announcements by this viewer. Set to 0 to skip speech synthesis or leave blank in the UI to restore the original level. |
| `ignoredUsers` | `[]` | Skip all announcements for these exact display names. |
| `ignoredEnterUsers` | `[]` | Skip room-entry announcements for these exact display names. |
| `maxQueueSize` | `5` | Maximum number of waiting announcements, including those being synthesized and excluding the one playing. When full, the queue drops the oldest waiting item. |
| `maxAgeSeconds` | `30` | Skip announcements that have waited longer than this many seconds. |
| `voiceCommandProviders` | `["native", "edge"]` | Services allowed with `/voice`. Use `native`, `edge` or IDs from `enabledProviders`. Fish Audio has its own setting below. |
| `enabledProviders` | `[]` | Enable any of `google`, `azure`, `elevenlabs`, `xfyun`, `volc`, `tencent`, `aliyun` and `minimax`. |
| `customProviderVoices` | `[]` | Extra voice IDs with their provider prefixes, such as `azure:zh-CN-XiaoyiNeural`. |
| `fishAudioEnabled` | `true` | Turn off Fish Audio without deleting saved voices or changing viewer assignments. |
| `providerVoiceNames` | `{}` | Optional names for entries in `customProviderVoices`, keyed by the full voice ID. |
| `providerTimeoutSeconds` | 30 per service | Per-request timeouts in whole seconds for `edge` and the eight services in `enabledProviders`. Override individual defaults with an object such as `{"azure": 45, "edge": 15}`. |
| `fishAudioTimeoutSeconds` | `60` | Maximum time in whole seconds for each Fish Audio synthesis request. Must be positive. Voice name lookups keep their separate 8-second timeout. |
| `maxLength` | `120` | Truncate each announcement to this many characters and append an ellipsis if it was longer. |
| `roomIds` | `[]` | An empty array includes all rooms. Use a list such as `[123456]` to select specific rooms. |
| `ownerRoomId` | `null` | Room number where the broadcaster can change another viewer’s voice. Set this separately from the room filter to enable broadcaster commands. |
| `allowFishAudioVoiceCommands` | `false` | Allows viewers and the broadcaster to select Fish Audio voices with `/voice`. |
| `followWebFallback` | `true` | Open an extra web connection for follows and shares in rooms connected by identity code. Restart the host after changing this setting. |
| `ui.enabled` | `true` | Start the local settings console with the plugin. |
| `ui.openBrowser` | `false` | Open the console in the default browser once the plugin starts listening. |
| `ui.port` | `3210` | Local console port, from 1 to 65535. |
| `events` | See below | A boolean switch for each event type. |

Chat (`text`), room entries (`enter`), follows (`follow`), likes (`like`) and paid highlighted messages (`superChat`) are enabled by default. Shares (`share`), paid gifts (`paidGift`), free gifts (`freeGift`) and fleet memberships (`member`) are disabled by default. Entries, follows, likes and shares require the [optional event bridge](#room-entries-follows-likes-and-shares).

### Change your voice in chat

Run `npm run voices` on the host to see the `displayName` values viewers can use with `/voice`. The [voice picker](https://voices.litomore.me) offers samples from the maintainer's catalog. Its selection can differ from the voices installed on your host.

Send a command in live chat, for example `/voice 彬彬` or `/voice siri 2 普通话`. Use `/voice Siri 2 粤语` for Cantonese or `/voice Siri 2 台湾口音` for Taiwanese Mandarin. Shared chat names ignore case and spacing. Existing voice IDs and full system names also work. The voice must be available on the host. Edge voices such as `/voice 晓晓` require the optional Edge TTS setup.

When 小明 selects 彬彬, the plugin announces “小明换成了彬彬的声音” in the selected voice. Chat commands follow the same room, sender and text-event filters as ordinary chat.

The broadcaster in `ownerRoomId` can send `/voice @小明 Siri 2 粤语` to change 小明’s current voice, even if 小明 has used the full daily allowance. Put double quotes around names containing spaces, as in `/voice @"User Name" 彬彬`. Use the original display name. This command preserves the viewer’s used count and they can choose again with their remaining allowance. The plugin checks the room number and the SDK’s room-owner role.

Under **Services**, choose a service and enable it. Turn on its **Allow … with /voice** switch and save. Select a voice in **Preview** to copy the command, such as `/voice azure:zh-CN-XiaoxiaoNeural` or `/voice fish:default`. For a saved Fish Audio model, use `/voice fish:<model-id>`. Only voices in the host’s catalog are available. A disabled service or denied command leaves the viewer’s voice and allowance unchanged.

The default allowance is three successful changes per day. For example, set `"dailyVoiceChangeLimit": 5` inside `users["小明"]` to give 小明 five changes. The allowance renews at midnight in the host’s time zone. Changing a viewer’s effective limit resets their used count immediately. A viewer with an explicit limit keeps their allowance when the default changes. Invalid IDs and repeat selections cost zero changes.

SQLite stores live voice choices and daily usage by exact display name. Each change checks the quota and updates the voice in a single transaction. The database sits beside the active JSON file and shares its base name, for example `config.sqlite3` for `config.json`. Custom readings, voice locks, and limits stay in JSON.

### Lock or unlock a viewer's voice

Set `users["小明"].voice` to an available voice name or identifier, such as `"Siri Voice 2 (zh-CN)"`. On startup or a valid hot reload, the plugin copies the configured voice to SQLite and locks the viewer's preference. Both the viewer's command and the broadcaster's command respect the lock. Applying or changing the lock preserves the viewer's usage count.

Delete just the `voice` field to unlock the viewer. Their last locked voice remains selected in SQLite until the next successful change. Other fields, such as `spokenName`, `replacements`, and `dailyVoiceChangeLimit`, can stay in the same entry. An empty entry is valid.

Upgrading automatically imports users with a legacy `voiceChangeUsage` entry on startup. To run the migration separately, use `npm start -- --migrate-state` (optionally with `--config /path/to/file.json`). Stop any older plugin still writing the same JSON before upgrading. The migration saves a backup beside the config, imports the stored voice and usage, then removes the imported fields from JSON. Voice-only entries retained in JSON become locks. To keep older manual preferences editable, stop the plugin and run `npm start -- --migrate-initial-voices` once **before starting the upgraded plugin**. This imports all current per-user JSON voices into SQLite, keeps any newer SQLite selection and usage, and removes the imported fields from JSON. Both migration commands back up the JSON before editing it.

### Custom readings

```json
{
  "default": {
    "replacements": {"233": "哈哈哈", "B站": "哔哩哔哩", "[doge]": ""}
  },
  "users": {
    "小明_Official": {
      "spokenName": "小明",
      "replacements": {"233": "笑死我了"}
    }
  }
}
```

When 小明_Official sends `B站 233 [doge]`, the plugin reads “小明说，哔哩哔哩 笑死我了”. Other viewers get the global reading “哈哈哈” for `233`. A viewer inherits every global entry except the keys they override. To keep a term verbatim for one viewer, set its reading to the original text, such as `"233": "233"`.

Matching is literal and case-sensitive. The plugin replaces every occurrence in a single left-to-right pass over the original body, taking the longest match at each position. Replacement text is final. An empty reading deletes the match. If the whole body disappears, chat is skipped and Super Chat still announces the sender and amount.

For display names matching `bili_<digits>` or `<digits>_bili`, the plugin says “bili” followed by the last four digits, read one at a time. For example, `bili_1276872634578` is read as “bili 4 5 7 8”. Shorter numbers use all their digits, so `07_bili` is read as “bili 0 7”.

Set `spokenName` to override a viewer’s default reading in every enabled event. Use the original display name for voice preferences and ignore lists. Language detection and the length limit apply to the resulting speech. Saving the file updates the readings for newly received messages. To preview a global reading, run `npm start -- --test "B站 233"`.

### Custom paths and migration

The plugin checks `--config /path/to/config.json` first, then the `BLIVECHAT_SAY_CONFIG` environment variable, then the default path. An explicit path must point to an existing file in the current format. To initialize or migrate settings into a new path, run `npm run config:init -- --config /path/to/config.json`.

On the first run with the default path, `npm run config:init`, `npm start` or `npm run check` creates the file. If the checkout contains legacy `config.json` and `user-voices.json` files, initialization merges them into the new file and preserves the originals. An existing destination file takes precedence. The legacy `#default` voice overrides the old global `voice` field during migration. Without legacy files, initialization uses the project defaults.

Legacy `templates` entries still work as event switches. An empty string disables the event and a nonempty string enables the built-in announcement. An explicit `events` setting for the same event takes precedence.

### Filtering and playback

The plugin skips image emotes, chat generated by gifts, messages mirrored from other rooms and messages generated by plugins. It plays one announcement at a time. Each online service can prepare up to two announcements in the background. When the speaker is free, the oldest ready announcement plays next. For example, while Fish Audio is still generating speech, a system voice or a completed Edge TTS request can play first. When the Fish Audio result arrives, it waits for the current announcement to finish.

The queue checks `maxAgeSeconds` from the time the message arrived, including synthesis time. If an announcement expires or the queue drops it, its audio will never play. By default, when the same viewer’s messages play consecutively in the same room, only the first includes the viewer’s name. A change of speaker, room or intervening announcement causes the name to be read again.

To skip the introduction on every chat message from 小明, open **Viewers**, select or add 小明, turn on **Read chat text only** and click **Save settings**. You can also set `"chatBodyOnly": true` in `users["小明"]`. When 小明 sends `你好`, you hear just “你好”. Super Chat and other announcements still include the viewer’s name.

Consecutive identical chat messages from the same viewer in the same room are spoken once. The viewer can repeat the message after another announcement. Each gift is announced even when consecutive gifts sound identical. If playback fails, the plugin logs the error and continues with the next item.

Disabling the plugin, closing the host or pressing Ctrl+C clears the queue and attempts to stop the current announcement. Playback skips the automatic interruption check. On shutdown, LitoMove Live Voices calls `killRunningSay()`. For the Swift backend it stops its own speech processes. For native `say` it uses the stop mechanism in `native-say`.

### Languages and voice selection

The plugin detects the display name and the message body separately. It runs Franc, LanguageDetect and TinyLD locally, using script and common English greetings as additional cues for short text. A name written in Latin letters, including one with digits, counts as English. In mixed Latin and East Asian text, Han characters indicate Chinese, kana indicate Japanese and Hangul indicates Korean. Digits, spaces, punctuation and emoji do not determine the language.

| Example | What the listener hears |
| --- | --- |
| `Alice` sends `Hello` | The name and message are read in English. |
| `bili_123123` sends `Hello` | The global default voice reads “bili 3 1 2 3”. The plugin skips language detection for the numeric ID and selects the message voice from “Hello”. The same rule applies to IDs such as `123123_bili`. A custom `spokenName` goes through normal name detection. |
| `Alice` sends `你好`, or `小明` sends `Hello` | Both parts use Chinese. Mixing English with Japanese or Korean similarly selects Japanese or Korean. |
| `小明` sends a Japanese message | A Chinese voice reads the name, then a Japanese voice reads the introduction and message when distinct matching voices are available. The same rule applies across Chinese, Japanese and Korean. |
| `LitoMore` sends an Arabic message | The global default voice reads the Chinese introduction. An installed Arabic voice reads the body. If none is available, the default voice reads the whole announcement. |
| `Alice` enters the room | The plugin announces `Alice进入了直播间` (“Alice entered the room”) and tries an installed Chinese voice even if no voice preference is set. |

Chat and Super Chat use both detected languages. When detection succeeds for only one part, that part determines the language. Messages containing only digits, emoji or punctuation use the viewer’s name. If only the name is identified as a language outside Chinese, English, Japanese and Korean, the plugin uses Chinese phrasing and the global voice. Entries, follows, likes, shares, gifts and memberships use the display name, with the English-name entry behavior shown above. A `--test` preview uses the sample text itself.

Voice selection starts with a configured `users[displayName].voice` lock, followed by the current SQLite choice and `default.voice`. With none set, ordinary playback uses the system default. A preference that matches the detected language is kept. When selecting another voice, the plugin tries the exact locale and then the language. It ranks candidates by quality (Premium, Enhanced, Standard), then favors Siri voices and higher Siri voice numbers. If detection or matching fails, it keeps the preferred voice. Mandarin, Taiwanese and Cantonese voices all match Chinese, so a selected voice such as Meijia or Sinji can read either simplified or traditional Chinese. Rate and output device come from `default`. The viewer’s `playbackGain` applies to both the name and the message, even when they use different voices.

Per-viewer settings use the exact display name, including names such as `default` and `#default`. Update the entry if a viewer changes their name. Removing a JSON entry clears that viewer’s manual preferences. Their current SQLite choice persists.

### Live configuration updates

At startup the plugin validates the configuration and caches the installed voices and their language codes. It checks file metadata every 300 ms and reloads settings and voices when the file changes, including when an editor saves by replacing the file. Message processing uses the in-memory configuration.

Changes to room filters, ignored users and event switches apply to newly received events. Queue settings also update live. The queue checks the voice again before playback. If the selected voice or spoken text has changed since synthesis, the queue discards the old audio and prepares the updated announcement. Speech already playing continues uninterrupted. To return to the system voice, set `default.voice` to `""`.

Unknown fields, invalid values, malformed JSON and unavailable voice names cause validation errors. At startup an error stops the plugin. During a reload the plugin keeps the entire last valid configuration. It also keeps that configuration if you delete the file and reloads when you recreate it. Run `npm run check` to validate settings and voice names.

When upgrading an older installation to multilingual announcements, disable **Native Speech** in the plugin manager, wait at least three seconds and enable it again. Repeat these steps to apply changes to `ui`. Changes to `followWebFallback` require a host restart. Other configuration edits take effect on save.

## Room entries, follows, likes and shares

The upstream 1.x plugin SDK exposes chat, gifts, memberships and Super Chat. An optional Python bridge forwards room entries, follows, likes and shares by adapting the host at startup. The standard chat-to-speech path works with the ordinary blivechat launcher.

On macOS, stop the running host and launch it from this checkout:

```sh
./bridge/start-blivechat.command
```

By default the launcher uses `blivechat/.venv/bin/python` in the sibling host checkout. For another location, run `./bridge/start-blivechat.command /path/to/blivechat`. Keep the terminal and the room page open with server forwarding enabled.

| Upstream event | Announcement | Plugin command |
| --- | --- | --- |
| Web `INTERACT_WORD_V2`, `msg_type=1` | Room entry | `BLIVECHAT_SAY_ENTER` |
| Open Platform `LIVE_OPEN_PLATFORM_LIVE_ROOM_ENTER` | Room entry | `BLIVECHAT_SAY_ENTER` |
| Web `INTERACT_WORD_V2`, `msg_type=2` | Follow | `BLIVECHAT_SAY_FOLLOW` |
| Open Platform `OPEN_LIVEROOM_INTERACT_WORD` | Follow | `BLIVECHAT_SAY_FOLLOW` |
| Web `INTERACT_WORD_V2`, `msg_type=3` | Share | `BLIVECHAT_SAY_SHARE` |
| Web `LIKE_INFO_V3_CLICK` | Like | `BLIVECHAT_SAY_LIKE` |
| Open Platform `LIVE_OPEN_PLATFORM_LIKE` | Like | `BLIVECHAT_SAY_LIKE` |

To hear “小明分享了直播间” when 小明 shares the stream, turn on **Shares** under **Events** and save, or set `events.share` to `true`. The switch takes effect on save. Rooms connected by identity code also need the web fallback enabled.

The bridge deduplicates retransmitted events of the same type. Each upstream user-like notification produces one announcement. Open Platform may group multiple taps into a single notification. Room-wide like totals (`LIKE_INFO_V3_UPDATE`) are ignored. Set `events.enter`, `events.follow` or `events.like` to `false` to mute that event type.

Rooms connected by identity code use the older `LIVE_OPEN_PLATFORM_*` stream. The newer follow event `OPEN_LIVEROOM_INTERACT_WORD` may be absent. By default, the bridge reuses the host’s Bilibili HTTP session to open a second, web-based connection for follows and shares. This listener starts and stops with the room. Chat, entries and likes continue over the original connection. The web connection can supply additional profile data for these events without repeating announcements or history entries. Set `followWebFallback` to `false` to disable the extra listener. For a custom configuration, launch with `BLIVECHAT_SAY_CONFIG=/path/to/config.json ./bridge/start-blivechat.command` so the bridge and plugin inherit the same path.

The web connection is subject to Bilibili authentication and anti-abuse checks. If it fails, check the host’s login state and logs. The bridge uses only events delivered by Bilibili and does not read browser credentials. Live like and share announcements still need verification with a real event after restarting the bridge. [Bilibili Open Platform follow event specification](https://openhome.bilibili.com/doc/4/c7b549c9-d5d6-0331-b510-465ed4107e01)

### Diagnose event delivery

`bridge/runtime-status.json` records the current process ID, received command names and counts, web listener status, and the `forwardedFollows`, `forwardedEnters`, `forwardedLikes` and `forwardedShares` counters. It omits identity codes, cookies and message bodies. Under `webListeners`, `connected` means the listener received a server heartbeat. `failed:InitError` or `failed:AuthError` indicates an initialization or authentication failure.

Use the two host log entries to trace an event from the bridge to the speech queue. The plugin emits the queue confirmations in Chinese.

| Event | Bridge forwarded the event | Plugin queued the announcement |
| --- | --- | --- |
| Entry | `Enter event forwarded` | `进场事件已接收并加入语音队列` |
| Follow | `Follow event forwarded` | `关注事件已接收并加入语音队列` |
| Like | `Like event forwarded` | `点赞事件已接收并加入语音队列` |
| Share | `Share event forwarded` | `分享事件已接收并加入语音队列` |

## Development

The [Test workflow](.github/workflows/test.yml) runs on pushes to `main`, pull requests and manual runs. Both jobs use Ubuntu. The first builds the settings UI and runs the plugin tests with the latest stable Node.js release. The second tests the bridge with Python 3.12. When the plugin needs a newer version of `voices`, update the pinned commit in the workflow.

```sh
npm run check
npm test
python3 -B -m unittest discover -s bridge -p 'test_*.py'
npm start -- --config ~/.config/blivechat-say/config.json --test "Testing my voice settings."
```

The client opens `ws://localhost:<BLC_PORT>/api/plugin/websocket` with the header `Authorization: Bearer <BLC_TOKEN>`, waits for `BLC_INIT`, then consumes JSON events and sends a heartbeat every 30 seconds. A disconnect or 35 seconds without a host message triggers a reconnect. The retry delay starts at one second and doubles up to ten seconds. A successful initialization resets the retry count. A revoked token or incompatible SDK ends the process. [blivechat plugin guide](https://github.com/xfgryujk/blivechat/wiki/插件系统) · [Python SDK message definitions](https://github.com/xfgryujk/blivechat/blob/dev/blcsdk/blcsdk/models.py)

The Node.js tests exercise the HTTP/WebSocket handshake and message frames over in-memory streams, including authentication, initialization, binary JSON frames, heartbeats, disconnects, decoding and queue behavior. They run without a listening port or audible output. The Windows speech backend still needs a playback check on a Windows machine.
