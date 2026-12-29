import type {Locale} from './i18n';

declare const __STATIC_DEMO__: boolean;
export const isDemo = typeof __STATIC_DEMO__ !== 'undefined' && __STATIC_DEMO__;

export class UiError extends Error {
  chinese: string;

  constructor(english: string, chinese: string) {
    super(english);
    this.chinese = chinese;
  }
}

export function errorText(error: Error | null, locale: Locale) {
  return locale === 'zh-CN' && error instanceof UiError ? error.chinese : error?.message ?? '';
}

export type EventKey = 'text' | 'enter' | 'follow' | 'like' | 'share' | 'superChat' | 'paidGift' | 'freeGift' | 'member';

type Viewer = {
  bilibiliUid?: string;
  voice?: string;
  playbackGain?: number;
  spokenName?: string;
  chatBodyOnly?: boolean;
  replacements?: Record<string, string>;
  dailyVoiceChangeLimit?: number;
  voiceChangeUsage?: unknown;
};

export type PlaybackSource = 'native' | 'edge' | 'fish';

type Speech = {
  voice: string;
  rate: number | null;
  audioDevice: string;
  volume: number | null;
  playbackGains: Record<PlaybackSource, number>;
  replacements: Record<string, string>;
  dailyVoiceChangeLimit: number;
};

type Config = {
  enabledProviders: string[];
  voiceCommandProviders: string[];
  customProviderVoices: string[];
  providerVoiceNames: Record<string, string>;
  providerTimeoutSeconds: Record<string, number>;
  default: Speech;
  fishAudioVoices: Record<string, string>;
  users: Record<string, Viewer>;
  events: Record<EventKey, boolean>;
  ignoredUsers: string[];
  ignoredEnterUsers: string[];
  roomIds: number[];
  ownerRoomId: number | null;
  allowFishAudioVoiceCommands: boolean;
  followWebFallback: boolean;
  ui: {enabled: boolean; openBrowser: boolean; port: number};
  maxQueueSize: number;
  maxAgeSeconds: number;
  fishAudioEnabled: boolean;
  fishAudioTimeoutSeconds: number;
  maxLength: number;
};

export type Provider = {
  presetsOnly?: boolean;
  id: string; name: string; model: string; docs: string; env: string[]; missing: string[]; voices: Voice[];
};

export type Snapshot = {providers: Provider[]; config: Config; path: string; revision: string; audioRevision: string; platform: 'darwin' | 'win32'};
export type ViewerVoiceState = Record<string, {voice: string | null; usedToday: number; limit: number}>;
export type Voice = {
  name: string;
  displayName: string;
  identifier?: string;
  language?: string;
  languageCode?: string;
  culture?: string;
  aliases?: string[];
  enabled?: boolean;
};

export type Replacement = {id: string; original: string; reading: string};
export type ViewerDraft = Omit<Viewer, 'replacements'> & {replacements?: Replacement[]};
type SpeechDraft = Omit<Speech, 'replacements' | 'dailyVoiceChangeLimit' | 'playbackGains'> & {
  replacements: Replacement[];
  dailyVoiceChangeLimit: number | null;
  playbackGains: Record<PlaybackSource, number | null>;
};

export type Draft = Omit<Config, 'default' | 'users' | 'roomIds' | 'maxQueueSize' | 'maxAgeSeconds' | 'fishAudioTimeoutSeconds' | 'providerTimeoutSeconds' | 'maxLength'> & {
  default: SpeechDraft;
  users: Record<string, ViewerDraft>;
  voiceChanges: Record<string, {voice: string | null; previous: string | null}>;
  roomIds: string;
  maxQueueSize: number | null;
  maxAgeSeconds: number | null;
  fishAudioTimeoutSeconds: number | null;
  providerTimeoutSeconds: Record<string, number | null>;
  maxLength: number | null;
};

export function replacement(original = '', reading = ''): Replacement {
  return {id: crypto.randomUUID(), original, reading};
}

function rows(values: Record<string, string>): Replacement[] {
  return Object.entries(values).map(([original, reading]) => replacement(original, reading));
}

export function toDraft(config: Config): Draft {
  const users = Object.fromEntries(Object.entries(config.users).map(([name, {replacements, ...user}]) => [
    name, replacements ? {...user, replacements: rows(replacements)} : user,
  ]));
  return {...config, default: {...config.default, replacements: rows(config.default.replacements)}, users, voiceChanges: {}, roomIds: config.roomIds.join(', ')};
}

function toReplacements(rows: Replacement[], name?: string) {
  const label = name ? `Readings for “${name}”` : 'Global readings';
  const chinese = name ? `「${name}」的自定义读音` : '全局自定义读音';
  const readings = new Map<string, string>();
  for (const {original, reading} of rows) {
    if (!original) throw new UiError(`${label} · Enter the original text for each reading.`, `${chinese}中有一条规则没有填写原文。`);
    if (readings.has(original)) throw new UiError(`${label} · “${original}” appears more than once.`, `${chinese}中重复填写了「${original}」。`);
    readings.set(original, reading);
  }
  return Object.fromEntries(readings);
}

function required(value: number | null, english: string, chinese: string) {
  if (value === null) throw new UiError(`Enter ${english}.`, `请填写${chinese}。`);
  return value;
}

export function audioSettings(draft: Draft) {
  const {native, edge, fish} = draft.default.playbackGains;
  return {fishAudioVoices: draft.fishAudioVoices, playbackGains: {native: native ?? 1, edge: edge ?? 1, fish: fish ?? 1}};
}

export function withoutAudioSettings<T extends {fishAudioVoices: unknown; default: {playbackGains: unknown}}>(config: T) {
  const {fishAudioVoices, default: {playbackGains, ...speech}, ...rules} = config;
  return {...rules, default: speech};
}

export function previewSettings(draft: Draft, fishModelId?: string) {
  const {replacements, dailyVoiceChangeLimit, playbackGains, ...speech} = draft.default;
  const voice = fishModelId && draft.fishAudioEnabled ? `fish:${fishModelId}` : speech.voice;
  const providerTimeoutSeconds = Object.fromEntries(Object.entries(draft.providerTimeoutSeconds).map(([id, seconds]) =>
    [id, required(seconds, `the ${id} synthesis timeout`, `${id} 合成超时`)]));
  const maxLength = required(draft.maxLength, 'the maximum number of characters per announcement', '最大播报字数');
  const audio = audioSettings(draft);
  return {
    default: {...speech, voice, playbackGains: audio.playbackGains, replacements: toReplacements(replacements)},
    enabledProviders: draft.enabledProviders, customProviderVoices: draft.customProviderVoices, maxLength, fishAudioVoices: audio.fishAudioVoices,
    providerTimeoutSeconds,
    fishAudioEnabled: draft.fishAudioEnabled,
    fishAudioTimeoutSeconds: required(draft.fishAudioTimeoutSeconds, 'the Fish Audio synthesis timeout', 'Fish Audio 合成超时'),
  };
}

export function toConfig(draft: Draft): Config {
  const {voiceChanges, ...rules} = draft;
  const {default: speech, maxLength, fishAudioTimeoutSeconds, providerTimeoutSeconds} = previewSettings(draft);
  const users = Object.fromEntries(Object.entries(draft.users).map(([name, {replacements, ...user}]) => [
    name, replacements ? {...user, replacements: toReplacements(replacements, name)} : user,
  ]));
  return {
    ...rules, users, maxLength, fishAudioTimeoutSeconds, providerTimeoutSeconds,
    default: {...speech, dailyVoiceChangeLimit: required(draft.default.dailyVoiceChangeLimit, 'the daily voice change limit', '每日换音次数')},
    roomIds: draft.roomIds.split(/[,，\s]+/u).filter(Boolean).map(Number),
    maxQueueSize: required(draft.maxQueueSize, 'the queue size', '队列上限'),
    maxAgeSeconds: required(draft.maxAgeSeconds, 'the maximum wait time', '等待时限'),
  };
}

export function settingsUpdate(draft: Draft, snapshot: Snapshot, audioDirty: boolean) {
  return {
    config: withoutAudioSettings(toConfig(draft)), revision: snapshot.revision, voiceChanges: draft.voiceChanges,
    audio: audioDirty ? {...audioSettings(draft), revision: snapshot.audioRevision} : undefined,
  };
}

export async function request<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  if (isDemo) {
    const {demoRequest} = await import('./demo');
    return demoRequest(path, method, data) as T;
  }
  const response = await fetch(`/api/${path}`, {
    method,
    headers: data === undefined ? undefined : {'Content-Type': 'application/json'},
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) {
    throw new UiError(result.error ?? `Request failed (HTTP ${response.status})`, result.errorZh ?? result.error ?? `请求失败（${response.status}）`);
  }
  return result;
}
