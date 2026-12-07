export type EventKey = 'text' | 'enter' | 'follow' | 'like' | 'superChat' | 'paidGift' | 'freeGift' | 'member';

type Viewer = {
  voice?: string;
  spokenName?: string;
  replacements?: Record<string, string>;
  dailyVoiceChangeLimit?: number;
  voiceChangeUsage?: unknown;
};

type Speech = {
  voice: string;
  rate: number | null;
  audioDevice: string;
  volume: number | null;
  replacements: Record<string, string>;
  dailyVoiceChangeLimit: number;
};

type Config = {
  default: Speech;
  users: Record<string, Viewer>;
  events: Record<EventKey, boolean>;
  ignoredUsers: string[];
  ignoredEnterUsers: string[];
  roomIds: number[];
  ownerRoomId: number | null;
  followWebFallback: boolean;
  maxQueueSize: number;
  maxAgeSeconds: number;
  maxLength: number;
};

export type Snapshot = {config: Config; path: string; revision: string; platform: 'darwin' | 'win32'};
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
type SpeechDraft = Omit<Speech, 'replacements' | 'dailyVoiceChangeLimit'> & {
  replacements: Replacement[];
  dailyVoiceChangeLimit: number | null;
};

export type Draft = Omit<Config, 'default' | 'users' | 'roomIds' | 'maxQueueSize' | 'maxAgeSeconds' | 'maxLength'> & {
  default: SpeechDraft;
  users: Record<string, ViewerDraft>;
  roomIds: string;
  maxQueueSize: number | null;
  maxAgeSeconds: number | null;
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
  return {...config, default: {...config.default, replacements: rows(config.default.replacements)}, users, roomIds: config.roomIds.join(', ')};
}

function toReplacements(rows: Replacement[], label: string) {
  const readings = new Map<string, string>();
  for (const {original, reading} of rows) {
    if (!original) throw new Error(`${label}中有一条规则没有填写原文。`);
    if (readings.has(original)) throw new Error(`${label}中重复填写了「${original}」。`);
    readings.set(original, reading);
  }
  return Object.fromEntries(readings);
}

function required(value: number | null, label: string) {
  if (value === null) throw new Error(`请填写${label}。`);
  return value;
}

export function previewSettings(draft: Draft) {
  const {replacements, dailyVoiceChangeLimit, ...speech} = draft.default;
  const maxLength = required(draft.maxLength, '最大播报字数');
  return {default: {...speech, replacements: toReplacements(replacements, '全局自定义读音')}, maxLength};
}

export function toConfig(draft: Draft): Config {
  const {default: speech, maxLength} = previewSettings(draft);
  const users = Object.fromEntries(Object.entries(draft.users).map(([name, {replacements, ...user}]) => [
    name, replacements ? {...user, replacements: toReplacements(replacements, `「${name}」的自定义读音`)} : user,
  ]));
  return {
    ...draft, users, maxLength,
    default: {...speech, dailyVoiceChangeLimit: required(draft.default.dailyVoiceChangeLimit, '每日换音次数')},
    roomIds: draft.roomIds.split(/[,，\s]+/u).filter(Boolean).map(Number),
    maxQueueSize: required(draft.maxQueueSize, '队列上限'),
    maxAgeSeconds: required(draft.maxAgeSeconds, '等待时限'),
  };
}

export async function request<T>(path: string, method = 'GET', data?: unknown): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method,
    headers: data === undefined ? undefined : {'Content-Type': 'application/json'},
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? `请求失败（${response.status}）`);
  return result;
}
