import {stat} from 'node:fs/promises';
import {loadConfig, userSettings, validateVoices} from './config.js';
import {openVoiceState} from './voice-state.js';
import {createVoiceCatalog} from './voice-selection.js';

async function signature(path) {
  try {
    const info = await stat(path, {bigint: true});
    return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
  } catch (error) {
    if (error.code === 'ENOENT') return 'missing';
    throw error;
  }
}

function localDate(date) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export async function watchConfig({path, getVoices, intervalMs = 300, now = () => new Date(), onChange = () => {},
  log = console.log, onError = console.error}) {
  const state = openVoiceState(path);
  let rules;
  let config;
  let catalog;
  let closed = false;
  let checking = false;
  let pending = Promise.resolve();
  let previous;
  let databaseVersion;
  let reloadError;

  function serialize(operation) {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  }

  async function refresh() {
    const current = await signature(path);
    if (closed) return;
    const version = state.version();
    if (current === previous && version === databaseVersion) return;
    previous = current;
    databaseVersion = version;
    try {
      const nextRules = await loadConfig(path);
      const next = state.effectiveConfig(nextRules);
      const nextCatalog = createVoiceCatalog(await getVoices(next));
      if (closed) return;
      validateVoices(next, nextCatalog);
      if (await signature(path) !== current || closed) throw new Error('配置已变更，请重试');
      state.resetLimits(nextRules);
      rules = nextRules;
      config = state.effectiveConfig(rules);
      catalog = nextCatalog;
      reloadError = undefined;
      onChange(config);
      log(`配置已加载：${path}（${Object.keys(config.users).length} 位用户）`);
    } catch (error) {
      reloadError = error;
      throw error;
    }
  }

  async function updateVoice(author, voice, ownerRoomId) {
    await refresh();
    if (reloadError) throw reloadError;
    if (closed) throw new Error('配置已关闭');
    const byOwner = ownerRoomId !== undefined;
    if (byOwner && (!rules.ownerRoomId || ownerRoomId !== rules.ownerRoomId)) throw new Error('主播房间不匹配');
    let nextCatalog = catalog;
    if (!nextCatalog.has(voice) && voice.startsWith('edge:')) {
      const users = {...config.users, [author]: {...userSettings(config, author), voice}};
      nextCatalog = createVoiceCatalog(await getVoices({...config, users}));
    }
    const selected = nextCatalog.get(voice);
    if (!selected) throw new Error(`音色「${voice}」不可用`);
    if (await signature(path) !== previous || closed) throw new Error('配置已变更或关闭，请重试');
    state.changeVoice(author, voice, {rules, catalog: nextCatalog, date: localDate(now()), byOwner});
    catalog = nextCatalog;
    config = state.effectiveConfig(rules);
    return selected.displayName ?? selected.name;
  }

  try {
    const migration = state.migrate();
    if (migration.migrated) log(`已迁移 ${migration.migrated} 位观众至 ${migration.databasePath}，原配置备份于 ${migration.backup}`);
    await refresh();
  } catch (error) {
    state.close();
    throw error;
  }
  const timer = setInterval(async () => {
    if (checking || closed) return;
    checking = true;
    try { await serialize(refresh); }
    catch (error) { if (!closed) onError(`配置加载失败，保留上一份有效配置：${path}：${error.message}`); }
    finally { checking = false; }
  }, intervalMs);
  return {
    get config() { return config; },
    get catalog() { return catalog; },
    setUserVoice: (author, voice, ownerRoomId) => serialize(() => updateVoice(author, voice, ownerRoomId)),
    close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      state.close();
    },
  };
}
