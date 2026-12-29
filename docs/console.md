# Settings console

[Getting started](../README.md#connect-to-blivechat) · [Speech services](speech-services.md) · [Configuration](configuration.md)

## Open the local settings UI

When blivechat starts the plugin, open [localhost:3210](http://localhost:3210) or [127.0.0.1:3210](http://127.0.0.1:3210) in your browser or add either address as a custom browser dock in OBS. Both addresses share the same settings and activity log. The console listens only on `127.0.0.1`, stays available while the plugin reconnects and closes when the plugin exits. Set `ui.openBrowser` to `true` in `config.json` to open a browser tab on startup.

The console opens in English by default. Use the language menu in the toolbar to switch to Simplified Chinese. Your browser remembers the choice. Changing the interface language leaves voice selection and spoken announcements unchanged.

You can pick and preview a voice, toggle announcements, and edit readings or viewer rules before starting blivechat. The preview plays on the computer running the console and uses your current edits. Choose **Load Edge voices** after setting up the optional Edge TTS environment.

The built-in console uses the plugin's configuration file. To edit settings while the plugin is off, run `npm run ui`. This also works with `ui.enabled` set to `false`. For a custom configuration, set `BLIVECHAT_SAY_CONFIG` or run `npm run ui -- --config /path/to/config.json`. Add `--port 3211` to override the configured port for this session.

If the console files are missing or the port is busy, the plugin logs a warning and keeps reading chat. Check the port or [rebuild the console](../CONTRIBUTING.md#develop-the-console).

## Manage viewers

The **Viewers** page combines individual rules, live voice choices and ignored names. Search by original display name, spoken name or voice. Use the arrow keys and Enter to select a result. The viewer’s current voice and daily usage update while the page is open.

The viewer list and details use the Bilibili avatar received for an exact display name. Click an avatar with an external-link icon to open that viewer’s profile in a new tab. Click the name to edit settings. If the plugin has only an Open ID, expand **Bilibili profile**, paste the public UID or profile URL and save. Clear the field to use the detected UID again. The running plugin can also ask blivechat for a manually linked account’s avatar. The pixel icon remains when no image is available.

The plugin stores avatar URLs and public UIDs in the local history database, including for viewers without rules. It caches incoming avatars when displayed. It does not automatically add these viewers to your settings. Restart the [event bridge](event-bridge.md) to pick up avatars from entries, follows, shares and likes. Existing logs without avatar data cannot supply past images.

Choose a voice under **Personal voice** and click **Save settings**. With **Lock voice** off, the viewer can still use `/voice`. Changes you make in the console leave the viewer’s daily allowance untouched.

Turn on **Lock voice** to block both viewer and broadcaster voice commands. Turning it off keeps the selected voice. Choose **Use default voice** to clear the personal choice and use the room default. The lock leaves [language selection](configuration.md#languages-and-voice-selection) unchanged.

Choose **Ignored** to review ignored viewers. You can ignore all announcements or just arrivals in the viewer’s settings. To edit several viewers, switch between names, review **Unsaved** and choose **Save settings** once. Use **Voice rules** for the room-wide daily limit and broadcaster controls.

## Balance playback volume

On macOS, use **Playback volume** in **Voices** to balance the playback levels of system voices, Edge TTS and Fish Audio. Each source accepts a multiplier from 0 to 2. Use 1 for the original level and 0 to mute the source. The preview uses your current edits.

To balance one viewer’s volume, select their original display name under **Viewers** and edit **Volume multiplier**. For example, enter `0.8` to lower their volume or `1.2` to raise it. Use **Preview viewer volume** to preview the edit with their selected voice, then choose **Save settings**. The multiplier follows the viewer when they change voices or providers.

On macOS, the plugin multiplies the viewer’s setting by the playback level of each voice source. For example, a Fish Audio level of `1.5` and a viewer multiplier of `0.8` give that viewer a final gain of `1.2`. On Windows, it multiplies the default volume (100 when unset) by the viewer’s setting and rounds to a whole number up to 100.

Choose **Save settings** once to save all pending changes across tabs, including the voice library and playback volume. The plugin stores the library and per-source playback multipliers in the SQLite database beside `config.json`. The first plugin startup after upgrading imports any existing `fishAudioVoices` and `default.playbackGains` values from JSON and backs up the file before removing the migrated fields.

## Activity log

Open [Activity log](http://127.0.0.1:3210/#history) to review messages, gifts, other room events and plugin connection or playback failures. Select **Chat only** for regular text messages. Combine an event type with a nickname or message search and a local time range. The end time includes the entire selected minute. The newest page refreshes every three seconds while you are at the top and no end time is set. Each page holds up to 50 entries.

Select **System** to see why a live announcement failed. Service synthesis timeouts and queue wait timeouts show which limit was reached, in seconds. Search by viewer, original message or error reason. For events without a message, the log shows the announcement text. Older failure entries have no details.

Recording starts when the updated plugin connects to blivechat. The plugin saves original messages for rooms selected by `roomIds`, including repeated messages, voice commands and messages muted by speech settings. It excludes mirrored and plugin-generated messages. Opening the standalone console lets you read existing history while the plugin is offline. Earlier messages that were never recorded cannot be recovered.

History stays on this computer in a separate SQLite file beside the active configuration, for example `config.history.sqlite3` for `config.json`. It persists across restarts with no automatic expiry. Keep the file private. To remove the history, close the plugin and standalone console, then delete only the history database and its associated `-wal` and `-shm` files if present.

## Troubleshoot the connection

If the host cannot find `node`, locate it with `command -v node` on macOS or `where.exe node` on Windows. Set the `run` field in the registered `plugin.json` to use that absolute path. For example, a Homebrew installation might use the following value.

```json
{"run": "\"/opt/homebrew/bin/node\" src/index.js"}
```

For a live connection, blivechat starts the plugin and supplies `BLC_PORT` and `BLC_TOKEN`. Use `--test` for standalone playback.

If the plugin loses its connection after sleep, it clears pending speech and reconnects automatically. New messages are read once the connection is ready. If chat is visible but speech stays silent after all eight retries, disable **Native Speech** in the plugin manager, wait at least three seconds, then enable it again.
