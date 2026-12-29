import defaults from '../../config.example.json' with {type: 'json'};
import {providers, providerVoices, validCloudVoice} from '../../src/providers.js';
import {cleanText, replaceContent} from '../../src/speech-text.js';
import {UiError, type Snapshot, type ViewerVoiceState, type Voice, type settingsUpdate} from './settings.ts';

const morning = '00000000000000000000000000000001';
const night = '00000000000000000000000000000002';
const voices: Record<string, Voice[]> = {
  native: [
    {name: 'Tingting', displayName: '婷婷', language: 'zh-CN'},
    {name: 'Meijia', displayName: '美佳', language: 'zh-TW'},
    {name: 'Sinji', displayName: '善怡', language: 'zh-HK'},
    {name: 'Samantha', displayName: 'Samantha', language: 'en-US'},
    {name: 'Kyoko', displayName: 'Kyoko', language: 'ja-JP'},
  ],
  edge: [
    {name: 'edge:zh-CN-XiaoxiaoNeural', displayName: '晓晓', language: 'zh-CN'},
    {name: 'edge:zh-CN-YunxiNeural', displayName: '云希', language: 'zh-CN'},
    {name: 'edge:en-US-JennyNeural', displayName: 'Jenny', language: 'en-US'},
    {name: 'edge:ja-JP-NanamiNeural', displayName: 'Nanami', language: 'ja-JP'},
  ],
  fish: [{name: 'fish:default', displayName: 'Fish Audio S3 Pro Free'}],
};

function sampleSettings(): Snapshot {
  return {
    path: '', platform: 'darwin', revision: '0', audioRevision: '0',
    // Only the public catalog is shared with the plugin. Credential states are fictional.
    providers: Object.entries(providers).map(([id, {name, model, env, docs}]) => ({
      id, name, model, env, docs, missing: ['fish', 'azure', 'google'].includes(id) ? [] : env,
      voices: id === 'fish' ? [] : providerVoices(id),
    })),
    config: {
      ...structuredClone(defaults),
      default: {...defaults.default, voice: 'Tingting', playbackGains: {native: 1, edge: 0.9, fish: 1},
        replacements: {'B站': '哔哩哔哩', TTS: 'text to speech'}},
      users: {
        '阿栗': {spokenName: '栗子', playbackGain: 0.85, chatBodyOnly: true, dailyVoiceChangeLimit: 5},
        '北极星': {voice: 'edge:zh-CN-YunxiNeural'},
        '小鱼干': {voice: 'fish:' + night, replacements: {'233': '哈哈哈'}},
        '风铃': {playbackGain: 1.1},
        Mika: {voice: 'Kyoko', spokenName: 'みか'},
        Pico: {dailyVoiceChangeLimit: 2},
      },
      ignoredUsers: ['EchoBot'], ignoredEnterUsers: ['纸飞机'],
      enabledProviders: ['azure', 'google'], voiceCommandProviders: ['native', 'edge', 'azure'],
      customProviderVoices: ['azure:zh-CN-XiaoyiNeural'], providerVoiceNames: {'azure:zh-CN-XiaoyiNeural': '晓伊'},
      allowFishAudioVoiceCommands: true, fishAudioVoices: {[morning]: 'Morning radio', [night]: 'Late night'},
      ownerRoomId: 12345, roomIds: [12345, 67890],
    },
  };
}

function sampleHistory(now: number) {
  const rows: [number, string, string, string, string?, string?][] = [
    [1, 'text', '阿栗', '欢迎来到今天的直播间'],
    [2, 'text', 'Pico', '/voice azure:zh-CN-XiaoxiaoNeural'],
    [3, 'follow', '纸飞机', ''],
    [4, 'superChat', 'Mika', 'Can we try a different voice?'],
    [6, 'system', '小鱼干', 'speechFailed', 'Queue wait exceeded 30 s.', '播报队列等待超时（30 秒）'],
    [7, 'text', '小鱼干', '233 今天是什么声音？'],
    [9, 'share', '北极星', ''],
    [10, 'enter', '风铃', ''],
    [12, 'like', '阿栗', ''],
    [18, 'text', 'Mika', 'こんばんは！'],
    [21, 'system', 'Pico', 'speechFailed', 'Edge synthesis timed out after 15 s.', 'Edge 合成超时（15 秒）'],
    [22, 'text', 'Pico', 'Testing TTS'],
    [25, 'member', '海盐', ''],
    [32, 'paidGift', '小满', '小花 × 3'],
    [47, 'freeGift', 'EchoBot', '人气票 × 1'],
    [50, 'system', '', 'connected'],
    [1440, 'text', '北极星', '明天见！'],
    [1442, 'enter', 'Pico', ''],
  ];
  return rows.map(([minutes, type, author, content, reasonEn, reason], index) => ({
    id: rows.length - index, time: now - minutes * 60_000, room: author === 'Mika' ? 67890 : 12345,
    type, author, content, details: reason ? {reason, reasonEn, message: rows[index + 1][3]} : undefined,
  }));
}

function validate(config: Snapshot['config']) {
  const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
  if (![config.maxLength, config.maxQueueSize, config.maxAgeSeconds, ...config.roomIds].every(positive)
    || (config.ownerRoomId !== null && !positive(config.ownerRoomId))) {
    throw new UiError('Enter positive whole numbers for room IDs and queue settings.', '房间号和队列设置必须是正整数。');
  }
  if (![config.fishAudioTimeoutSeconds, ...Object.values(config.providerTimeoutSeconds)].every(n => positive(n) && n <= 2147483)) {
    throw new UiError('Timeouts must be whole seconds from 1 to 2147483.', '合成超时必须是 1 到 2147483 之间的整数秒。');
  }
  if (!config.customProviderVoices.every(validCloudVoice)) throw new UiError('Invalid custom voice ID.', '自定义音色 ID 无效。');
  const users = Object.values(config.users);
  const gains = [...Object.values(config.default.playbackGains), ...users.map(user => user.playbackGain ?? 1)];
  if (gains.some(gain => !Number.isFinite(gain) || gain < 0 || gain > 2)) {
    throw new UiError('Volume multipliers must be between 0 and 2.', '音量倍率必须在 0 到 2 之间。');
  }
  if (users.some(user => user.bilibiliUid && !/^[1-9]\d{0,19}$/u.test(user.bilibiliUid))) {
    throw new UiError('Enter a valid numeric Bilibili UID.', '请输入有效的 B 站数字 UID。');
  }
  if (config.default.rate !== null && !positive(config.default.rate)) {
    throw new UiError('Enter a positive whole number for the speech rate.', '语速必须是正整数。');
  }
  for (const item of [config.default, ...users]) {
    if (item.voice?.startsWith('fish:') && !/^fish:(default|[a-f0-9]{32})$/iu.test(item.voice)) {
      throw new UiError('Invalid Fish Audio model ID.', 'Fish Audio 音色 ID 无效。');
    }
    if (item.dailyVoiceChangeLimit !== undefined && !(item.dailyVoiceChangeLimit === 0 || positive(item.dailyVoiceChangeLimit))) {
      throw new UiError('Enter a nonnegative daily limit.', '换音次数必须是非负整数。');
    }
  }
}

// One in-memory session per page. Unknown routes never fall through to the host API.
export function createDemo(now = Date.now()) {
  const snapshot = sampleSettings();
  const history = sampleHistory(now);
  const viewers: ViewerVoiceState = Object.assign(Object.create(null), {
    '阿栗': {voice: 'azure:zh-CN-XiaoyiNeural', usedToday: 2, limit: 5},
    '风铃': {voice: 'Meijia', usedToday: 1, limit: 3},
    '海盐': {voice: 'fish:' + morning, usedToday: 1, limit: 3},
    '小满': {voice: 'edge:zh-CN-XiaoxiaoNeural', usedToday: 3, limit: 3},
    Pico: {voice: 'azure:zh-CN-XiaoxiaoNeural', usedToday: 1, limit: 2},
    Nova: {voice: 'Samantha', usedToday: 1, limit: 3},
  });

  return (path: string, method = 'GET', data?: unknown) => {
    const [route, query] = path.split('?');
    const params = new URLSearchParams(query);
    switch (method + ' ' + route) {
      case 'GET settings': return structuredClone(snapshot);
      case 'GET voices': return structuredClone(voices[params.get('source') ?? 'native'] ?? []);
      case 'GET viewer-state': return structuredClone(viewers);
      case 'PUT settings': {
        const {config, voiceChanges, audio} = structuredClone(data as ReturnType<typeof settingsUpdate>);
        const next = {...config, fishAudioVoices: audio?.fishAudioVoices ?? snapshot.config.fishAudioVoices,
          default: {...snapshot.config.default, ...config.default, playbackGains: audio?.playbackGains ?? snapshot.config.default.playbackGains}};
        validate(next);
        for (const [name, {voice}] of Object.entries(voiceChanges)) {
          if (voice === null && !viewers[name]?.usedToday) delete viewers[name];
          else viewers[name] = {voice, usedToday: viewers[name]?.usedToday ?? 0,
            limit: viewers[name]?.limit ?? next.default.dailyVoiceChangeLimit};
        }
        for (const [name, state] of Object.entries(viewers)) {
          const limit = next.users[name]?.dailyVoiceChangeLimit ?? next.default.dailyVoiceChangeLimit;
          if (state.limit !== limit) Object.assign(state, {limit, usedToday: 0});
        }
        snapshot.config = next;
        snapshot.revision = String(Number(snapshot.revision) + 1);
        return structuredClone({...snapshot, viewerState: viewers});
      }
      case 'PUT fish-audio':
        snapshot.config.fishAudioEnabled = (data as {enabled: boolean}).enabled;
        snapshot.revision = String(Number(snapshot.revision) + 1);
        return {revision: snapshot.revision};
      case 'GET fish-model': {
        const id = params.get('id') ?? '';
        return {title: snapshot.config.fishAudioVoices[id] || 'Demo · ' + id.slice(0, 6)};
      }
      case 'POST preview': {
        const {text, settings} = data as {text: string; settings: Snapshot['config']};
        const reading = cleanText(replaceContent(text, settings.default.replacements, undefined), settings.maxLength);
        if (!reading) throw new UiError('Nothing to read after replacements.', '替换后的文本为空。');
        return {reading};
      }
      case 'GET history': {
        const search = params.get('q')?.toLowerCase();
        const matches = history.filter(row => (!params.has('type') || row.type === params.get('type'))
          && (!params.has('from') || row.time >= Number(params.get('from')))
          && (!params.has('until') || row.time < Number(params.get('until')))
          && (!params.has('beforeTime') || row.time < Number(params.get('beforeTime')))
          && (!search || [row.author, row.content, row.details?.message, row.details?.reason, row.details?.reasonEn]
            .some(value => value?.toLowerCase().includes(search))));
        return {entries: matches.slice(0, 12), more: matches.length > 12};
      }
      default: throw new Error('Unsupported demo operation');
    }
  };
}

export const demoRequest = createDemo();
