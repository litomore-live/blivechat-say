import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {dirname, isAbsolute, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import example from '../config.example.json' with {type: 'json'};
import {isFishModelId, isFishVoice} from './fish-audio.js';
import {cloudSources, cloudSource, validCloudVoice} from './providers.js';
import {LocalizedError} from './localized-error.js';

export function configPath(env = process.env, home = homedir()) {
  const base = env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : join(home, '.config');
  return join(base, 'blivechat-say', 'config.json');
}

export const defaultConfigPath = configPath();
const defaults = {
  ...example, fishAudioVoices: {},
  default: {...example.default, playbackGains: {native: 1, edge: 1, fish: 1}},
};
const speechKeys = ['voice', 'rate', 'audioDevice', 'volume'];
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonnegativeInteger = value => Number.isSafeInteger(value) && value >= 0;

function validateTimeout(seconds, key) {
  // Node timers above the signed 32-bit millisecond limit fire after just 1 ms.
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds * 1000 > 2_147_483_647) {
    throw new LocalizedError(`${key} must be a whole number from 1 to 2147483 seconds.`, `${key} 必须是 1 到 2147483 之间的整数（秒）`);
  }
}

function validateVoiceLimit(limit, path) {
  if (!nonnegativeInteger(limit)) throw new LocalizedError(`${path} must be a nonnegative integer.`, `${path} 必须是非负整数`);
}

function validatePlaybackGain(gain, path) {
  if (!Number.isFinite(gain) || gain < 0 || gain > 2) {
    throw new LocalizedError(`${path} must be a number from 0 to 2.`, `${path} 必须是 0 到 2 的数字`);
  }
}

function validateReplacements(value, path) {
  if (!isObject(value) || Object.entries(value).some(([key, reading]) => !key.length || typeof reading !== 'string')) {
    throw new LocalizedError(`${path} must be an object with nonempty keys and string values.`, `${path} 必须是以非空字符串为键、字符串为值的对象`);
  }
}

export function validateConfig(input, platform = process.platform) {
  if (!isObject(input)) throw new LocalizedError('Settings must be a JSON object.', '配置必须是 JSON 对象');
  // Older configs used an empty template to turn off an event.
  const {templates, ...settings} = input;
  for (const key of Object.keys(settings)) {
    if (!Object.hasOwn(defaults, key)) throw new LocalizedError(`Unknown setting “${key}”.`, `未知配置项：${key}`);
  }
  for (const key of ['default', 'fishAudioVoices', 'providerVoiceNames', 'providerTimeoutSeconds', 'users', 'templates', 'events', 'ui']) {
    if (input[key] !== undefined && !isObject(input[key])) throw new LocalizedError(`${key} must be an object.`, `${key} 必须是对象`);
  }
  const ui = {...defaults.ui, ...settings.ui};
  for (const key of Object.keys(ui)) {
    if (!Object.hasOwn(defaults.ui, key)) throw new LocalizedError(`Unknown UI setting “${key}”.`, `未知控制台配置项：${key}`);
  }
  for (const key of ['enabled', 'openBrowser']) {
    if (typeof ui[key] !== 'boolean') throw new LocalizedError(`ui.${key} must be a boolean.`, `ui.${key} 必须是布尔值`);
  }
  if (!Number.isInteger(ui.port) || ui.port < 1 || ui.port > 65535) {
    throw new LocalizedError('ui.port must be an integer from 1 to 65535.', 'ui.port 必须是 1 到 65535 的整数');
  }
  const events = {...defaults.events};
  for (const [key, template] of Object.entries(templates ?? {})) {
    if (!Object.hasOwn(events, key) || typeof template !== 'string') {
      throw new LocalizedError(`Invalid legacy template “${key}”.`, `无效的旧模板：${key}`);
    }
    events[key] = template.length > 0;
  }
  for (const [key, enabled] of Object.entries(settings.events ?? {})) {
    if (!Object.hasOwn(events, key) || typeof enabled !== 'boolean') {
      throw new LocalizedError(`Invalid event switch “${key}”.`, `无效的播报开关：${key}`);
    }
    events[key] = enabled;
  }
  const config = {...defaults, ...settings, default: {...defaults.default, ...settings.default}, users: {...settings.users}, events, ui};
  for (const [key, allowed] of [['enabledProviders', cloudSources], ['voiceCommandProviders', ['native', 'edge', ...cloudSources]]]) {
    const ids = config[key];
    if (!Array.isArray(ids) || ids.some(id => !allowed.includes(id)) || new Set(ids).size !== ids.length) {
      throw new LocalizedError(`Invalid or duplicate speech provider in ${key}.`, `${key} 中的语音服务无效或重复`);
    }
  }
  if (!Array.isArray(config.customProviderVoices) || !config.customProviderVoices.every(validCloudVoice)
    || new Set(config.customProviderVoices).size !== config.customProviderVoices.length) {
    throw new LocalizedError('Invalid or duplicate provider voice ID.', '服务音色 ID 无效或重复');
  }
  for (const [voice, name] of Object.entries(config.providerVoiceNames)) {
    if (!config.customProviderVoices.includes(voice) || typeof name !== 'string' || !name.trim()) {
      throw new LocalizedError('Enter a name for a saved custom voice ID.', '请为已保存的自定义音色 ID 填写名称');
    }
  }
  const fishAudioVoices = {};
  for (const [id, name] of Object.entries(settings.fishAudioVoices ?? defaults.fishAudioVoices)) {
    if (!isFishModelId(id) || typeof name !== 'string') {
      throw new LocalizedError('fishAudioVoices must map 32-digit hexadecimal Model IDs to voice names.', 'fishAudioVoices 必须以 32 位十六进制 Model ID 为键、音色名称为值');
    }
    const modelId = id.toLowerCase();
    if (Object.hasOwn(fishAudioVoices, modelId)) {
      throw new LocalizedError(`Duplicate Fish Audio Model ID “${modelId}”.`, `Fish Audio Model ID 重复：${modelId}`);
    }
    fishAudioVoices[modelId] = name.trim();
  }
  config.fishAudioVoices = fishAudioVoices;
  for (const key of Object.keys(config.default)) {
    if (!Object.hasOwn(defaults.default, key)) throw new LocalizedError(`Unknown default setting “${key}”.`, `未知默认配置项：${key}`);
  }
  const gains = config.default.playbackGains;
  if (!isObject(gains)) throw new LocalizedError('default.playbackGains must be an object.', 'default.playbackGains 必须是对象');
  for (const [source, gain] of Object.entries(gains)) {
    if (!Object.hasOwn(defaults.default.playbackGains, source)) {
      throw new LocalizedError(`Unknown playback source “${source}”.`, `未知播放音量来源：${source}`);
    }
    validatePlaybackGain(gain, `default.playbackGains.${source}`);
  }
  config.default.playbackGains = {...defaults.default.playbackGains, ...gains};
  validateReplacements(config.default.replacements, 'default.replacements');
  validateVoiceLimit(config.default.dailyVoiceChangeLimit, 'default.dailyVoiceChangeLimit');
  for (const key of ['fishAudioEnabled', 'allowFishAudioVoiceCommands', 'followWebFallback']) {
    if (typeof config[key] !== 'boolean') throw new LocalizedError(`${key} must be a boolean.`, `${key} 必须是布尔值`);
  }
  for (const key of ['ignoredUsers', 'ignoredEnterUsers']) {
    if (!Array.isArray(config[key]) || !config[key].every(name => typeof name === 'string' && name.trim())) {
      throw new LocalizedError(`${key} must be an array of nonempty viewer names.`, `${key} 必须是非空用户名组成的数组`);
    }
  }
  for (const key of ['voice', 'audioDevice']) {
    if (typeof config.default[key] !== 'string') throw new LocalizedError(`default.${key} must be a string.`, `default.${key} 必须是字符串`);
  }
  for (const key of ['maxQueueSize', 'maxAgeSeconds', 'maxLength']) {
    if (!Number.isSafeInteger(config[key]) || config[key] < 1) {
      throw new LocalizedError(`${key} must be a positive integer.`, `${key} 必须是正整数`);
    }
  }
  config.providerTimeoutSeconds = {...defaults.providerTimeoutSeconds, ...settings.providerTimeoutSeconds};
  for (const [id, seconds] of Object.entries(config.providerTimeoutSeconds)) {
    if (!Object.hasOwn(defaults.providerTimeoutSeconds, id)) {
      throw new LocalizedError(`Unknown timeout provider “${id}”.`, `未知的超时设置服务：${id}`);
    }
    validateTimeout(seconds, `providerTimeoutSeconds.${id}`);
  }
  validateTimeout(config.fishAudioTimeoutSeconds, 'fishAudioTimeoutSeconds');
  if (!Array.isArray(config.roomIds) || !config.roomIds.every(id => Number.isSafeInteger(id) && id > 0)) {
    throw new LocalizedError('Room IDs must be positive integers.', 'roomIds 必须是正整数数组');
  }
  if (config.ownerRoomId !== null && (!Number.isSafeInteger(config.ownerRoomId) || config.ownerRoomId < 1)) {
    throw new LocalizedError('ownerRoomId must be a positive integer or null.', 'ownerRoomId 必须是直播间号（正整数）或 null');
  }
  const {rate, volume, audioDevice} = config.default;
  if (rate !== null && (!Number.isInteger(rate) || (platform === 'win32' ? rate < -10 || rate > 10 : rate <= 0))) {
    throw platform === 'win32'
      ? new LocalizedError('Windows speech rate must be an integer from −10 to 10.', 'Windows rate 必须是 -10 到 10 的整数')
      : new LocalizedError('macOS speech rate must be a positive integer.', 'macOS rate 必须是正整数');
  }
  if (volume !== null && (!Number.isInteger(volume) || volume < 0 || volume > 100)) {
    throw new LocalizedError('Volume must be an integer from 0 to 100.', 'volume 必须是 0 到 100 的整数');
  }
  if (platform === 'darwin' && volume !== null) {
    throw new LocalizedError('Volume is only available on Windows. On macOS, adjust the system volume.', 'volume 仅支持 Windows；macOS 请调整系统音量');
  }
  if (platform === 'win32' && audioDevice) {
    throw new LocalizedError('Audio output selection is only available on macOS.', 'audioDevice 仅支持 macOS');
  }
  for (const [author, settings] of Object.entries(config.users)) {
    if (!author.trim() || !isObject(settings)) {
      throw new LocalizedError('Each viewer must have a nonempty name and a settings object.', 'users 中的用户名不能为空，每位用户的设置必须是对象');
    }
    for (const [key, value] of Object.entries(settings)) {
      const path = `users[${JSON.stringify(author)}].${key}`;
      if (key === 'replacements') validateReplacements(value, path);
      else if (key === 'playbackGain') validatePlaybackGain(value, path);
      else if (key === 'dailyVoiceChangeLimit') validateVoiceLimit(value, path);
      else if (key === 'bilibiliUid') {
        if (typeof value !== 'string' || !/^[1-9]\d{0,19}$/u.test(value)) {
          throw new LocalizedError('Enter a valid numeric Bilibili UID.', '请输入有效的 B 站数字 UID');
        }
      } else if (key === 'chatBodyOnly') {
        if (typeof value !== 'boolean') throw new LocalizedError(`${path} must be a boolean.`, `${path} 必须是布尔值`);
      } else if (key === 'voiceChangeUsage') {
        if (!isObject(value) || typeof value.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value.date)
          || typeof value.inherited !== 'boolean' || !nonnegativeInteger(value.limit)
          || !nonnegativeInteger(value.count) || value.count > value.limit) {
          throw new LocalizedError(`Invalid date, limit or usage count in ${path}.`, `${path} 的日期、上限或已用次数无效`);
        }
      } else if (key !== 'voice' && key !== 'spokenName') {
        throw new LocalizedError(`Unknown viewer setting “${path}”.`, `未知用户配置项：${path}`);
      } else if (typeof value !== 'string' || !value.trim()) {
        throw new LocalizedError(`${path} must be a nonempty string.`, `${path} 必须是非空字符串`);
      }
    }
  }
  return config;
}

export async function loadConfig(path = defaultConfigPath) {
  return validateConfig(JSON.parse(await readFile(path, 'utf8')));
}

export function configFileSettings(config, existing) {
  const {fishAudioVoices, default: {playbackGains, ...speech}, ...settings} = config;
  const result = {default: speech, ...settings};
  // Preserve legacy values until the database migration has removed them.
  if (Object.hasOwn(existing, 'fishAudioVoices')) result.fishAudioVoices = existing.fishAudioVoices;
  if (Object.hasOwn(existing.default ?? {}, 'playbackGains')) result.default.playbackGains = existing.default.playbackGains;
  return result;
}

export function validateVoices(config, catalog) {
  function check(voice, english, chinese) {
    if (voice && !catalog.has(voice)) {
      throw new LocalizedError(`${english} “${voice}” is unavailable. Run npm run voices to see the full names.`,
        `${chinese}音色「${voice}」不可用，请运行 npm run voices 查看完整名称`);
    }
  }
  check(config.default.voice, 'Default voice', '默认');
  for (const [author, settings] of Object.entries(config.users)) {
    check(settings.voice, `${author}’s voice`, `用户「${author}」的`);
  }
}

export function userSettings(config, author) {
  if (typeof author === 'string' && Object.hasOwn(config.users, author)) return config.users[author];
}

export function preferredVoice(config, author) {
  return userSettings(config, author)?.voice ?? config.default.voice;
}

export function sourceForVoice(voice) {
  if (isFishVoice(voice)) return 'fish';
  return cloudSource(voice) ?? (voice?.startsWith('edge:') ? 'edge' : 'native');
}

export function voiceDisabled(config, voice) {
  const id = cloudSource(voice);
  return id ? !config.enabledProviders.includes(id) : !config.fishAudioEnabled && isFishVoice(voice);
}

export function speechOptions(config, {platform = process.platform, author, catalog, language, autoSelectVoice = false, voice: override} = {}) {
  const {voice, rate, audioDevice, volume} = config.default;
  const preferred = preferredVoice(config, author);
  let selectedVoice = override || (catalog && (preferred || autoSelectVoice) ? catalog.select(preferred, language, voice) : preferred);
  if (voiceDisabled(config, selectedVoice)) selectedVoice = voiceDisabled(config, voice) ? '' : voice;
  const options = {skipRunningCheck: true};
  if (selectedVoice) options.voice = selectedVoice;
  if (rate !== null) options.rate = rate;
  if (platform === 'darwin' && audioDevice) options.audioDevice = audioDevice;
  if (platform === 'win32' && volume !== null) options.volume = volume;
  return options;
}

async function optionalJSON(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}

// Copy settings once without changing the original files or overwriting an existing config.
export async function initializeConfig({path = defaultConfigPath,
  legacyDirectory = fileURLToPath(new URL('..', import.meta.url))} = {}) {
  try { await readFile(path, 'utf8'); return path; }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const legacyInput = await optionalJSON(join(legacyDirectory, 'config.json'));
  const voicesInput = await optionalJSON(join(legacyDirectory, 'user-voices.json'));
  const legacy = legacyInput === undefined ? {} : legacyInput;
  const voices = voicesInput === undefined ? {} : voicesInput;
  if (!isObject(legacy) || !isObject(voices)) throw new Error('旧配置必须是 JSON 对象');
  const input = {...legacy};
  const speech = {};
  for (const key of speechKeys) {
    if (Object.hasOwn(input, key)) { speech[key] = input[key]; delete input[key]; }
  }
  const users = {};
  for (const [author, voice] of Object.entries(voices)) {
    if (!author.trim() || typeof voice !== 'string' || !voice.trim()) throw new Error('旧用户音色配置无效');
    if (author === '#default') speech.voice = voice;
    else Object.defineProperty(users, author, {value: {voice}, enumerable: true});
  }
  const config = validateConfig({...input, default: {...speech, ...input.default}, users: {...users, ...input.users}});
  await mkdir(dirname(path), {recursive: true});
  try { await writeFile(path, `${JSON.stringify(configFileSettings(config, input), null, 2)}\n`, {flag: 'wx'}); }
  catch (error) { if (error.code !== 'EEXIST') throw error; }
  return path;
}
