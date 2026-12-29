# blivechat-say

![Alice sends “Hello!” in Bilibili Live. The plugin queues the message and selects a voice. A macOS or Windows system voice, Microsoft Edge TTS, or Fish Audio S3 Pro Free synthesizes “Alice says, Hello!” The host plays the audio.](docs/cover.svg)

`blivechat-say` reads Bilibili Live chat aloud on the computer running the [blivechat](https://github.com/xfgryujk/blivechat) backend. Give each viewer a voice, teach the plugin how to pronounce names and decide which room events to announce. If the backend runs on a remote server or in a container, audio plays there.

**[Try Demo](https://litomore-live.github.io/blivechat-say/)** · Change a viewer’s voice, preview a custom reading or explore the activity log. The demo uses sample data and shows the text that would be spoken. No installation or API keys required. Refresh to reset your changes.

## Install and try a voice

Use macOS or Windows with Node.js 24 or newer and a version of blivechat that supports plugin SDK 1.x. Install system voices for the languages you want to hear. On macOS, install the Xcode Command Line Tools for the Swift speech helper.

[Install the plugin and its speech library from source](CONTRIBUTING.md#install-from-source). Then run these commands from `blivechat-say` to create your configuration, list installed voices and hear a sample before connecting to a room.

```sh
npm run config:init
npm run voices
npm start -- --test "Hello from the live room."
```

Leave `default.voice` empty to use the system default, or copy a full `name` or `identifier` from `npm run voices` into your [configuration](docs/configuration.md). On macOS, you can download more voices under **Accessibility** in System Settings.

## Connect to blivechat

Choose the registration method that matches your installation.

- **macOS installer** · If `blivechat`, `voices` and `blivechat-say` share a parent directory, run `npm run install:plugin` from `blivechat-say`. To specify another host directory, run `npm run install:plugin -- --blivechat /path/to/blivechat`. The installer registers and enables the plugin in place.
- **Manual installation on macOS or Windows** · If you installed both folders under `blivechat/data/plugins/`, the host can discover the plugin there. Enable it in the next step.

### Enable room forwarding

1. Restart blivechat so it discovers the plugin.
2. In the plugin manager, make sure **Native Speech** is enabled.
3. In the room settings, turn on **Relay messages through the server**, connect to the room and send a chat message.

When Alice sends `Hello!`, you should hear “Alice says, Hello!” If chat appears but you hear nothing, check the [activity log](docs/console.md#activity-log) and [connection troubleshooting](docs/console.md#troubleshoot-the-connection).

## Open the local settings UI

Open [localhost:3210](http://localhost:3210) on the host or add it as a browser dock in OBS. To edit settings while the plugin is off, run `npm run ui`. The console supports English and Simplified Chinese.

### Choose a speech service

System voices work offline. Microsoft Edge TTS needs an internet connection and an optional helper. Both work without an API key. For Fish Audio, Azure, MiniMax, ElevenLabs and other providers, see the [service setup and voice IDs](docs/speech-services.md).

In **Services**, select a voice and preview it. Choose **Set as default** or assign the voice to a viewer under **Viewers**, then choose **Save settings**. Online previews and live announcements send text to the selected provider and may incur charges.

## Change your voice in chat

Send `/voice 彬彬` or `/voice Siri 2 粤语` in chat to select a voice available on the host. Viewers get three successful changes per day by default. Services that require credentials start with chat selection turned off. See [voice commands and limits](docs/configuration.md#change-your-voice-in-chat).

## User guides

| Guide | What you can do |
| --- | --- |
| [Settings console](docs/console.md) | Manage viewers, adjust volume and diagnose missed announcements. |
| [Speech services](docs/speech-services.md) | Set credentials, add custom voices and tune synthesis timeouts. |
| [Configuration](docs/configuration.md) | [Customize pronunciations](docs/configuration.md#custom-readings), filter chat and control [language selection](docs/configuration.md#languages-and-voice-selection). |
| [Event bridge](docs/event-bridge.md) | Enable room entries, follows, likes and shares with the optional Python bridge. |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for local development, tests and the static demo. [MAINTENANCE.md](MAINTENANCE.md) covers the speech library version used in CI and GitHub Pages deployment.

## License

MIT
