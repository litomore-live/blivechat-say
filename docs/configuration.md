# Configuration

[Getting started](../README.md) · [Settings console](console.md) · [Speech services](speech-services.md)

[Fields](#fields) · [Voice commands](#change-your-voice-in-chat) · [Voice locks](#lock-or-unlock-a-viewers-voice) · [Readings](#custom-readings) · [Migration](#custom-paths-and-migration) · [Playback](#filtering-and-playback) · [Languages](#languages-and-voice-selection) · [Live updates](#live-configuration-updates)

The default file is `~/.config/blivechat-say/config.json`. On Windows, look under `.config\blivechat-say\config.json` in your user profile. If `XDG_CONFIG_HOME` is an absolute path, the plugin uses `$XDG_CONFIG_HOME/blivechat-say/config.json`.

You can set only the fields you want to override. The plugin fills in the rest from the [default configuration](../config.example.json). This example lowers the volume for 小明, mutes 小李, disables like announcements and enables paid gifts. Replace the example voice names with installed names from `npm run voices`.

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

## Fields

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
| `enabledProviders` | `[]` | Enable any of `google`, `azure`, `elevenlabs`, `xfyun`, `volc`, `tencent`, `aliyun`, `minimax` and `mimo`. |
| `customProviderVoices` | `[]` | Extra voice IDs with their provider prefixes, such as `azure:zh-CN-XiaoyiNeural`. |
| `fishAudioEnabled` | `true` | Turn off Fish Audio without deleting saved voices or changing viewer assignments. |
| `providerVoiceNames` | `{}` | Optional names for entries in `customProviderVoices`, keyed by the full voice ID. |
| `providerTimeoutSeconds` | 30 per service | Per-request timeouts in whole seconds for `edge` and the services in `enabledProviders`. Override individual defaults with an object such as `{"azure": 45, "edge": 15}`. |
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

Chat (`text`), room entries (`enter`), follows (`follow`), likes (`like`) and paid highlighted messages (`superChat`) are enabled by default. Shares (`share`), paid gifts (`paidGift`), free gifts (`freeGift`) and fleet memberships (`member`) are disabled by default. Entries, follows, likes and shares require the [optional event bridge](event-bridge.md).

## Change your voice in chat

Run `npm run voices` on the host to see the `displayName` values viewers can use with `/voice`. The [voice picker](https://voices.litomore.me) offers samples from the maintainer's catalog. Its selection can differ from the voices installed on your host.

Send a command in live chat, for example `/voice 彬彬` or `/voice siri 2 普通话`. Use `/voice Siri 2 粤语` for Cantonese or `/voice Siri 2 台湾口音` for Taiwanese Mandarin. Shared chat names ignore case and spacing. Existing voice IDs and full system names also work. The voice must be available on the host. Edge voices such as `/voice 晓晓` require the optional Edge TTS setup.

When 小明 selects 彬彬, the plugin announces “小明换成了彬彬的声音” in the selected voice. Chat commands follow the same room, sender and text-event filters as ordinary chat.

The broadcaster in `ownerRoomId` can send `/voice @小明 Siri 2 粤语` to change 小明’s current voice, even if 小明 has used the full daily allowance. Put double quotes around names containing spaces, as in `/voice @"User Name" 彬彬`. Use the original display name. This command preserves the viewer’s used count and they can choose again with their remaining allowance. The plugin checks the room number and the SDK’s room-owner role.

Under **Services**, choose a service and enable it. Turn on its **Allow … with /voice** switch and save. Select a voice in **Preview** to copy the command, such as `/voice azure:zh-CN-XiaoxiaoNeural` or `/voice fish:default`. For a saved Fish Audio model, use `/voice fish:<model-id>`. Only voices in the host’s catalog are available. A disabled service or denied command leaves the viewer’s voice and allowance unchanged.

The default allowance is three successful changes per day. For example, set `"dailyVoiceChangeLimit": 5` inside `users["小明"]` to give 小明 five changes. The allowance renews at midnight in the host’s time zone. Changing a viewer’s effective limit resets their used count immediately. A viewer with an explicit limit keeps their allowance when the default changes. Invalid IDs and repeat selections cost zero changes.

SQLite stores live voice choices and daily usage by exact display name. Each change checks the quota and updates the voice in a single transaction. The database sits beside the active JSON file and shares its base name, for example `config.sqlite3` for `config.json`. Custom readings, voice locks, and limits stay in JSON.

## Lock or unlock a viewer's voice

Set `users["小明"].voice` to an available voice name or identifier, such as `"Siri Voice 2 (zh-CN)"`. On startup or a valid hot reload, the plugin copies the configured voice to SQLite and locks the viewer's preference. Both the viewer's command and the broadcaster's command respect the lock. Applying or changing the lock preserves the viewer's usage count.

Delete just the `voice` field to unlock the viewer. Their last locked voice remains selected in SQLite until the next successful change. Other fields, such as `spokenName`, `replacements`, and `dailyVoiceChangeLimit`, can stay in the same entry. An empty entry is valid.

Upgrading automatically imports users with a legacy `voiceChangeUsage` entry on startup. To run the migration separately, use `npm start -- --migrate-state` (optionally with `--config /path/to/file.json`). Stop any older plugin still writing the same JSON before upgrading. The migration saves a backup beside the config, imports the stored voice and usage, then removes the imported fields from JSON. Voice-only entries retained in JSON become locks. To keep older manual preferences editable, stop the plugin and run `npm start -- --migrate-initial-voices` once **before starting the upgraded plugin**. This imports all current per-user JSON voices into SQLite, keeps any newer SQLite selection and usage, and removes the imported fields from JSON. Both migration commands back up the JSON before editing it.

## Custom readings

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

## Custom paths and migration

The plugin checks `--config /path/to/config.json` first, then the `BLIVECHAT_SAY_CONFIG` environment variable, then the default path. An explicit path must point to an existing file in the current format. To initialize or migrate settings into a new path, run `npm run config:init -- --config /path/to/config.json`.

On the first run with the default path, `npm run config:init`, `npm start` or `npm run check` creates the file. If the checkout contains legacy `config.json` and `user-voices.json` files, initialization merges them into the new file and preserves the originals. An existing destination file takes precedence. The legacy `#default` voice overrides the old global `voice` field during migration. Without legacy files, initialization uses the project defaults.

Legacy `templates` entries still work as event switches. An empty string disables the event and a nonempty string enables the built-in announcement. An explicit `events` setting for the same event takes precedence.

## Filtering and playback

The plugin skips image emotes, chat generated by gifts, messages mirrored from other rooms and messages generated by plugins. It plays one announcement at a time. Each online service can prepare up to two announcements in the background. When the speaker is free, the oldest ready announcement plays next. For example, while Fish Audio is still generating speech, a system voice or a completed Edge TTS request can play first. When the Fish Audio result arrives, it waits for the current announcement to finish.

The queue checks `maxAgeSeconds` from the time the message arrived, including synthesis time. If an announcement expires or the queue drops it, its audio will never play. By default, when the same viewer’s messages play consecutively in the same room, only the first includes the viewer’s name. A change of speaker, room or intervening announcement causes the name to be read again.

To skip the introduction on every chat message from 小明, open **Viewers**, select or add 小明, turn on **Read chat text only** and click **Save settings**. You can also set `"chatBodyOnly": true` in `users["小明"]`. When 小明 sends `你好`, you hear just “你好”. Super Chat and other announcements still include the viewer’s name.

Consecutive identical chat messages from the same viewer in the same room are spoken once. The viewer can repeat the message after another announcement. Each gift is announced even when consecutive gifts sound identical. If playback fails, the plugin logs the error and continues with the next item.

Disabling the plugin, closing the host or pressing Ctrl+C clears the queue and attempts to stop the current announcement. Playback skips the automatic interruption check. On shutdown, the speech library calls `killRunningSay()`. For the Swift backend it stops its own speech processes. For native `say` it uses the stop mechanism in `native-say`.

## Languages and voice selection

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

## Live configuration updates

At startup the plugin validates the configuration and caches the installed voices and their language codes. It checks file metadata every 300 ms and reloads settings and voices when the file changes, including when an editor saves by replacing the file. Message processing uses the in-memory configuration.

Changes to room filters, ignored users and event switches apply to newly received events. Queue settings also update live. The queue checks the voice again before playback. If the selected voice or spoken text has changed since synthesis, the queue discards the old audio and prepares the updated announcement. Speech already playing continues uninterrupted. To return to the system voice, set `default.voice` to `""`.

Unknown fields, invalid values, malformed JSON and unavailable voice names cause validation errors. At startup an error stops the plugin. During a reload the plugin keeps the entire last valid configuration. It also keeps that configuration if you delete the file and reloads when you recreate it. Run `npm run check` to validate settings and voice names.

When upgrading an older installation to multilingual announcements, disable **Native Speech** in the plugin manager, wait at least three seconds and enable it again. Repeat these steps to apply changes to `ui`. Changes to `followWebFallback` require a host restart. Other configuration edits take effect on save.
