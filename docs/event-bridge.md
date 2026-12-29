# Room entries, follows, likes and shares

[Connect to blivechat](../README.md#connect-to-blivechat) · [Event settings](configuration.md#fields) · [Upstream event mapping](../CONTRIBUTING.md#bridge-events)

The upstream 1.x plugin SDK exposes chat, gifts, memberships and Super Chat. An optional Python bridge forwards room entries, follows, likes and shares by adapting the host at startup. The standard chat-to-speech path works with the ordinary blivechat launcher.

## Start the bridge

On macOS, stop the running host and run the launcher from the `blivechat-say` directory.

```sh
./bridge/start-blivechat.command
```

By default the launcher uses `blivechat/.venv/bin/python` in the sibling host checkout. For another location, run `./bridge/start-blivechat.command /path/to/blivechat`. Keep the terminal and the room page open with server forwarding enabled.

## Choose announcements

To hear “小明分享了直播间” when 小明 shares the stream, turn on **Shares** under **Events** and save, or set `events.share` to `true`. The switch takes effect on save. Rooms connected by identity code also need the web fallback enabled.

The bridge deduplicates retransmitted events of the same type. Each upstream user-like notification produces one announcement. Open Platform may group multiple taps into a single notification. Room-wide like totals (`LIKE_INFO_V3_UPDATE`) are ignored. Set `events.enter`, `events.follow` or `events.like` to `false` to mute that event type.

## Rooms connected by identity code

Rooms connected by identity code use the older `LIVE_OPEN_PLATFORM_*` stream. The newer follow event `OPEN_LIVEROOM_INTERACT_WORD` may be absent. By default, the bridge reuses the host’s Bilibili HTTP session to open a second, web-based connection for follows and shares. This listener starts and stops with the room. Chat, entries and likes continue over the original connection. The web connection can supply additional profile data for these events without repeating announcements or history entries. Set `followWebFallback` to `false` to disable the extra listener. For a custom configuration, launch with `BLIVECHAT_SAY_CONFIG=/path/to/config.json ./bridge/start-blivechat.command` so the bridge and plugin inherit the same path.

The web connection is subject to Bilibili authentication and anti-abuse checks. If it fails, check the host’s login state and logs. The bridge uses only events delivered by Bilibili and does not read browser credentials. Live like and share announcements still need verification with a real event after restarting the bridge. [Bilibili Open Platform follow event specification](https://openhome.bilibili.com/doc/4/c7b549c9-d5d6-0331-b510-465ed4107e01)

## Diagnose event delivery

`bridge/runtime-status.json` records the current process ID, received command names and counts, web listener status, and the `forwardedFollows`, `forwardedEnters`, `forwardedLikes` and `forwardedShares` counters. It omits identity codes, cookies and message bodies. Under `webListeners`, `connected` means the listener received a server heartbeat. `failed:InitError` or `failed:AuthError` indicates an initialization or authentication failure.

Use the two host log entries to trace an event from the bridge to the speech queue. The plugin emits the queue confirmations in Chinese.

| Event | Bridge forwarded the event | Plugin queued the announcement |
| --- | --- | --- |
| Entry | `Enter event forwarded` | `进场事件已接收并加入语音队列` |
| Follow | `Follow event forwarded` | `关注事件已接收并加入语音队列` |
| Like | `Like event forwarded` | `点赞事件已接收并加入语音队列` |
| Share | `Share event forwarded` | `分享事件已接收并加入语音队列` |
