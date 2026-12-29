# Speech services

[Getting started](../README.md#choose-a-speech-service) · [Settings console](console.md) · [Voice commands](configuration.md#change-your-voice-in-chat)

## System voices and Microsoft Edge

Open [Services](http://127.0.0.1:3210/#services) in the local console. System voices work offline. Edge TTS needs the optional Edge helper and an internet connection. Neither requires an API key.

Run `npm run voices` from `blivechat-say` to see installed system voices. Choose a voice in **Voices** or set [`default.voice`](configuration.md) to its name or identifier.

For Microsoft Edge voices, install the optional dependency in the `voices` directory beside `blivechat-say` using the [Edge TTS setup instructions](https://github.com/litomore-live/voices/blob/main/CONTRIBUTING.md#edge-online-voices). Run `npm run voices -- --edge` and copy an ID such as `edge:zh-CN-XiaoxiaoNeural` into `default.voice` or a viewer’s `users` entry. The plugin loads the online directory when a configured voice uses Edge. Text selected for Edge synthesis is sent to Microsoft.

## Cloud credentials and voice IDs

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
| [Xiaomi MiMo](https://mimo.mi.com/docs/zh-CN/api/audio/tts-post) | `MIMO_API_KEY` (standard API key) | `mimo:冰糖` |

The services below Fish Audio in the table start disabled. To use one, enable it in **Services** and save. Pick a preset or, where supported, enter a custom voice ID without the provider prefix. Preview it, set it as the default or assign it under **Viewers**, then save your changes. These services use each provider’s default speaking rate.

## Use Xiaomi MiMo

Create a standard API key in the [MiMo console](https://mimo.mi.com/platform/console). Set `MIMO_API_KEY` on the host and restart it. Under **Services** → **Xiaomi MiMo**, enable the service and save. The `mimo-v2.5-tts` model accepts preset voices only. Select one to preview it. To let viewers use commands such as `/voice mimo:冰糖`, enable chat selection for MiMo and save.

Xiaomi lists this model as [free for a limited time](https://mimo.mi.com/docs/zh-CN/price/pay-as-you-go). Check the current offer before broadcasting. The [rate limit](https://mimo.mi.com/docs/zh-CN/api/guidance/rate-limit) is 100 requests per minute for this model across all keys on the account. Each synthesis request counts once, even for a short chat message. Previews share this limit.

## Custom voices and chat commands

Under **Preview** → **Manage custom voice IDs**, enter a voice ID and an optional display name. You can paste the ID with or without its service prefix. Choose **Preview by ID** to try it with the current preview text before adding it. Choose **Add voice**, then **Save settings** to keep it. Selecting a saved entry changes the preview voice. Removing it leaves existing assignments intact. System voices and Edge use their own voice directories.

Each service has its own `/voice` switch for viewers and the broadcaster. Chat selection starts off for all services that need credentials. System voices and Microsoft Edge keep their existing default of allowing chat selection. Turning off chat selection leaves current assignments, previews and console controls available.

## Synthesis and queue limits

Under **Synthesis and queue limits**, **Synthesis timeout** applies to a single request for the selected online service. Fish Audio defaults to 60 seconds. Edge and all other providers default to 30 seconds each. Previews use edits immediately. Save settings to apply them to new live announcements.

**Queue wait for all voices** is shared across all services and matches **Events** → **Speech queue** → **Maximum wait**. It includes synthesis and waiting for earlier audio to finish. Previews skip this queue. If synthesis can take 40 seconds, try a 60-second service timeout and a 75-second queue wait.

## Fallbacks and costs

Turning a service off preserves assignments and routes speech to the global voice or the system default. Missing credentials trigger local system speech for live announcements. Invalid credentials, expired tokens and provider errors appear in the activity log. The preview estimate counts the sample before readings and length limits. It does not check your balance or enforce a free tier. Online speech sends the announcement to the selected provider and can incur charges, including previews. Check trial eligibility, billing and broadcast rights before going live.

## Use Fish Audio S3 Pro Free

Set `FISH_AUDIO_S3_PRO_FREE_API_KEY` in the environment of the process that starts blivechat or the local settings UI. Run `npm run voices -- --fish` to see the built-in Fish Audio voice. Set `default.voice` or a viewer's `voice` to `fish:default`, or use `fish:<model-id>` with the Model ID copied from a Fish Audio voice. You can choose either option in the settings UI. After saving, run `npm start -- --test "你好，欢迎来到直播间！"` to hear the configured default. [Fish Audio Quick Start](https://docs.fish.audio/developer-guide/getting-started/quickstart)

Under **Services** → **Fish Audio**, turn off **Enable Fish Audio** to route Fish Audio announcements and viewer previews to the global default voice. If the default also uses Fish Audio, the system default takes over. The switch saves immediately and leaves other edits unsaved. Announcements already playing finish normally. Queued Fish Audio messages switch to the fallback voice, including those still being synthesized. Turn Fish Audio back on to resume using the saved assignments.

Open **Manage custom voice IDs** and paste a 32-digit hexadecimal Model ID. While Fish Audio is off, previews, online name lookups and Fish Audio selections via `/voice` are disabled.

To reuse a voice, choose **Get name** to fill in its Fish Audio title or enter a display name yourself, then choose **Add voice**. Saved voices appear in the default and viewer voice pickers. Existing assignments keep their Model IDs and appear as custom voices after removal from the library. [Fish Audio Get Model API](https://docs.fish.audio/api-reference/endpoint/model/get-model)

Text selected for Fish Audio synthesis is sent to Fish Audio under the free model's fair-use limits. Fish Audio uses the same selected voice across languages, and its rate is limited to 0.5–2×. The API key stays in the process environment. [Fish Audio TTS API reference](https://docs.fish.audio/api-reference/endpoint/openapi-v1/text-to-speech)

## Proxy settings

The plugin and standalone settings UI use `HTTPS_PROXY` or `HTTP_PROXY` for outgoing fetch requests, including Fish Audio synthesis and voice lookups. Set these variables in the environment that starts blivechat or the UI. Use `NO_PROXY` to bypass specific hosts. Localhost connections stay direct.

If neither proxy is set, macOS uses the static HTTP and HTTPS proxies in System Settings. A rule-based proxy such as Surge can still choose a direct connection. To disable automatic proxy selection for the plugin, set `NODE_USE_ENV_PROXY=0`. Restart the plugin or standalone UI after changing proxy settings.
