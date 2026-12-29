import {createHash, randomUUID} from 'node:crypto';
import {readFileSync, renameSync} from 'node:fs';
import {readFile, realpath, rm, stat, writeFile} from 'node:fs/promises';
import {basename, dirname, join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {configFileSettings, userSettings, validateConfig, validateVoices} from './config.js';
import {cloudSources, providerInfo} from './providers.js';
import {isFishModelId, lookupFishModel, speakFishAudio} from './fish-audio.js';
import {previewSpeech} from './speech.js';
import {createVoiceCatalog} from './voice-selection.js';
import {openVoiceState, readViewerVoiceState} from './voice-state.js';
import {accountAvatar, readProfiles, viewerAvatar} from './profiles.js';
import {historyPath, historyTypes, readHistory} from './history.js';
import {LocalizedError} from './localized-error.js';

class HttpError extends LocalizedError {
  constructor(status, english, chinese) {
    super(english, chinese);
    this.status = status;
  }
}

function json(response, status, data) {
  response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'});
  response.end(JSON.stringify(data));
}

async function body(request) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(415, 'The request must use JSON.', '请求必须使用 JSON');
  }
  const maxBytes = 1024 * 1024;
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({destroyOnReturn: false})) {
    size += chunk.length;
    if (size > maxBytes) {
      request.resume();
      throw new HttpError(413, 'Settings exceed 1 MiB.', '配置超过 1 MiB');
    }
    chunks.push(chunk);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'The request must be a JSON object.', '请求必须是 JSON 对象');
  }
  return value;
}

const revisionOf = contents => createHash('sha256').update(contents).digest('hex');

function checkRevision(contents, revision) {
  if (revisionOf(contents) !== revision) {
    throw new HttpError(409, 'Settings changed elsewhere. Reload before saving.', '配置文件已在别处修改。请重新载入配置后再保存。');
  }
}

async function saveConfig(path, config, revision, commit) {
  const target = await realpath(path);
  if (!config) {
    commit(() => checkRevision(readFileSync(target), revision));
    return revision;
  }
  const {mode} = await stat(target);
  const temporary = join(dirname(target), `.${basename(target)}.${randomUUID()}.tmp`);
  const contents = `${JSON.stringify(config, null, 2)}\n`;
  try {
    await writeFile(temporary, contents, {flag: 'wx', mode: mode & 0o777});
    // Recheck after writing the temporary file, with no await between the check and rename.
    commit(() => {
      checkRevision(readFileSync(target), revision);
      renameSync(temporary, target);
    });
  } finally {
    await rm(temporary, {force: true});
  }
  return revisionOf(contents);
}

function historyFilters(params) {
  const type = params.get('type');
  const query = params.get('q')?.trim();
  const invalid = new HttpError(400, 'Invalid log filters.', '运行日志筛选条件无效');
  function integer(key) {
    if (!params.has(key)) return;
    const value = params.get(key);
    if (!/^\d+$/u.test(value) || !Number.isSafeInteger(Number(value))) throw invalid;
    return Number(value);
  }
  const from = integer('from');
  const until = integer('until');
  const time = integer('beforeTime');
  const id = integer('beforeId');
  if ((type && !historyTypes.includes(type)) || query?.length > 256 ||
    (from !== undefined && until !== undefined && from >= until) ||
    (time === undefined) !== (id === undefined) || id === 0) throw invalid;
  return {type, query, from, until, before: id ? {time, id} : undefined};
}

function withViewerChanges(rules, changes) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
    throw new HttpError(400, 'Invalid viewer voice changes.', '观众换音设置无效');
  }
  const users = {...rules.users};
  for (const [name, change] of Object.entries(changes)) {
    const valid = value => value === null || (typeof value === 'string' && value.trim());
    if (!name.trim() || !valid(change?.voice) || !valid(change?.previous)) {
      throw new HttpError(400, 'Invalid viewer voice changes.', '观众换音设置无效');
    }
    if (change.voice !== null) {
      Object.defineProperty(users, name, {value: {voice: change.voice}, enumerable: true});
    }
  }
  return {...rules, users};
}

export function createUiApi(path, {platform = process.platform, list, configured, play, lookupFish = lookupFishModel, fetchImage = fetch}) {
  let previewing = false;
  let fishRequests = new AbortController();
  const validate = input => validateConfig(input, platform);
  const fishDisabled = () => new HttpError(409, 'Fish Audio is turned off.', 'Fish Audio 已关闭');
  const fishEnabled = async () => validate(JSON.parse(await readFile(path, 'utf8'))).fishAudioEnabled;
  const audioConflict = () => new HttpError(409, 'The library or volume changed elsewhere. Reload before saving.', '音色库或播放音量已在别处修改。请重新载入后再保存。');
  function validateAudio(input) {
    if (input?.fishAudioVoices === undefined || input.playbackGains === undefined) {
      throw new HttpError(400, 'Missing voice library or playback volume settings.', '缺少音色库或播放音量设置');
    }
    const {fishAudioVoices, playbackGains, revision} = input;
    const config = validate({fishAudioVoices, default: {playbackGains}});
    return {fishAudioVoices: config.fishAudioVoices, playbackGains: config.default.playbackGains, revision};
  }
  function withState(operation) {
    const state = openVoiceState(path);
    try { return operation(state); }
    finally { state.close(); }
  }
  function snapshot(config, revision) {
    return withState(state => {
      const audio = state.audioSettings(config);
      return {config: state.withAudioSettings(config, audio), providers: providerInfo(), revision, audioRevision: audio.revision, platform, path};
    });
  }

  return async (request, response, next) => {
    if (!request.url?.startsWith('/api/')) return next();
    const {localPort} = request.socket;
    const {origin} = request.headers;
    const host = request.headers.host?.toLowerCase();
    const local = host === `127.0.0.1:${localPort}` || host === `localhost:${localPort}`
      || (localPort === 80 && (host === '127.0.0.1' || host === 'localhost'));
    if (!local || (origin !== undefined && origin !== new URL(`http://${host}`).origin)) {
      return json(response, 403, {error: 'Use the local console to access this endpoint.', errorZh: '请从本地控制台访问此接口'});
    }

    try {
      const url = new URL(request.url, `http://${host}`);
      switch (`${request.method} ${url.pathname}`) {
        case 'POST /api/viewer-profiles': {
          const {names} = await body(request);
          if (!Array.isArray(names) || names.some(name => typeof name !== 'string')) {
            throw new HttpError(400, 'Invalid viewer names.', '观众昵称无效');
          }
          return json(response, 200, readProfiles(historyPath(path), names));
        }
        case 'GET /api/viewer-avatar': {
          const name = url.searchParams.get('name');
          const uid = url.searchParams.get('uid');
          let avatar;
          if (name && uid) {
            const config = validate(JSON.parse(await readFile(path, 'utf8')));
            if (userSettings(config, name)?.bilibiliUid === uid) avatar = await accountAvatar(uid, fetchImage);
          } else if (name) {
            avatar = await viewerAvatar(historyPath(path), name, fetchImage);
          }
          if (!avatar) return response.writeHead(404).end();
          response.writeHead(200, {'Content-Type': avatar.mime, 'Cache-Control': 'private, max-age=86400',
            'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin'});
          return response.end(avatar.image);
        }
        case 'GET /api/history':
          return json(response, 200, readHistory(path, historyFilters(url.searchParams)));
        case 'GET /api/settings': {
          const contents = await readFile(path, 'utf8');
          const config = validate(JSON.parse(contents));
          return json(response, 200, snapshot(config, revisionOf(contents)));
        }
        case 'GET /api/voices': {
          const source = url.searchParams.get('source') ?? 'native';
          if (!['native', 'edge', 'fish', ...cloudSources].includes(source)) throw new HttpError(400, 'Unknown voice source.', '未知音色来源');
          return json(response, 200, await list(source));
        }
        case 'GET /api/viewer-state': {
          const config = validate(JSON.parse(await readFile(path, 'utf8')));
          return json(response, 200, readViewerVoiceState(path, config));
        }
        case 'GET /api/fish-model': {
          const id = url.searchParams.get('id');
          if (!id || !isFishModelId(id)) throw new HttpError(400, 'Enter a 32-digit hexadecimal Model ID.', '请输入 32 位十六进制 Model ID');
          const {signal} = fishRequests;
          if (!await fishEnabled()) throw fishDisabled();
          return json(response, 200, {title: await lookupFish(id.toLowerCase(), signal)});
        }
        case 'PUT /api/fish-audio': {
          const {enabled, revision} = await body(request);
          const contents = await readFile(path, 'utf8');
          checkRevision(contents, revision);
          // Save only the switch, leaving other console edits and legacy settings alone.
          const updated = {...JSON.parse(contents), fishAudioEnabled: enabled};
          validate(updated);
          const saved = await saveConfig(path, updated, revision, commit => commit());
          if (!enabled) {
            fishRequests.abort(fishDisabled());
            fishRequests = new AbortController();
          }
          return json(response, 200, {revision: saved});
        }
        case 'PUT /api/settings': {
          const {config: input, revision, voiceChanges = {}, audio: audioInput} = await body(request);
          const contents = await readFile(path, 'utf8');
          checkRevision(contents, revision);
          const stored = JSON.parse(contents);
          const config = validate(input);
          const fileSettings = configFileSettings(config, stored);
          const rules = validate(fileSettings);
          const audio = audioInput === undefined ? undefined : validateAudio(audioInput);
          const effective = withViewerChanges(withState(state => state.withAudioSettings(rules, audio)), voiceChanges);
          const changedViewers = Object.keys(voiceChanges).length > 0;
          const changedFile = !isDeepStrictEqual(rules, validate(stored));
          if (changedFile || changedViewers) {
            validateVoices(effective, createVoiceCatalog(await configured(effective)));
          }
          const saved = await saveConfig(path, changedFile ? fileSettings : null, revision, saveRules => {
            if (!changedViewers && !audio) return saveRules();
            // Check all conflicts before replacing the file. A failed rename rolls back the database edits.
            const conflict = withState(state => state.saveSettings(rules, voiceChanges, audio, saveRules));
            if (conflict === 'audio') throw audioConflict();
            if (conflict === 'viewer') {
              throw new HttpError(409, 'A viewer changed voices. Reload before saving.', '观众已更换音色，请重新载入后再保存。');
            }
          });
          return json(response, 200, {...snapshot(rules, saved), viewerState: readViewerVoiceState(path, rules)});
        }
        // Older console tabs still send audio-only saves here.
        case 'PUT /api/audio-settings': {
          const audio = validateAudio(await body(request));
          const rules = validate(JSON.parse(await readFile(path, 'utf8')));
          const saved = withState(state => state.saveAudioSettings(rules, audio, audio.revision));
          if (!saved) throw audioConflict();
          return json(response, 200, saved);
        }
        case 'POST /api/preview': {
          if (previewing) throw new HttpError(409, 'Wait for the current preview to finish.', '正在试听，请等播放结束');
          const {text, settings, author} = await body(request);
          if (typeof text !== 'string' || !text.trim()) throw new HttpError(400, 'Enter some preview text.', '请输入试听文本');
          const config = validate(settings);
          if (previewing) throw new HttpError(409, 'Wait for the current preview to finish.', '正在试听，请等播放结束');
          previewing = true;
          try {
            const catalog = createVoiceCatalog(await configured(config));
            validateVoices(config, catalog);
            // A stale browser tab must respect the switch saved in another tab.
            const {signal} = fishRequests;
            const saved = validate(JSON.parse(await readFile(path, 'utf8')));
            config.fishAudioEnabled &&= saved.fishAudioEnabled;
            config.enabledProviders = config.enabledProviders.filter(id => saved.enabledProviders.includes(id));
            const sayFish = (text, options) => speakFishAudio(text, options, signal);
            await previewSpeech(text, {config, catalog, say: play, sayFish, author, platform, useExactVoice: true});
          } finally {
            previewing = false;
          }
          return json(response, 200, {});
        }
        default:
          return json(response, 404, {error: 'Endpoint not found.', errorZh: '找不到接口'});
      }
    } catch (error) {
      const status = error.status ?? (request.method === 'GET' ? 500 : 400);
      return json(response, status, error instanceof LocalizedError
        ? {error: error.english, errorZh: error.message}
        : {error: error.message});
    }
  };
}
