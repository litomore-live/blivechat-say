import {stat} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {loadConfig, sourceForVoice, userSettings, validateVoices, voiceDisabled} from './config.js';
import {providers} from './providers.js';
import {assertVoiceUnlocked, localDate, openVoiceState} from './voice-state.js';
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

export async function watchConfig({path, getVoices, intervalMs = 300, now = () => new Date(), onChange = () => {},
  log = console.log, onError = console.error, keepLegacyAudioConfig = false}) {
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
      // Switching Fish on or off doesn't change the catalog. Don't wait for online discovery.
      const onlyFishSwitch = config && config.fishAudioEnabled !== next.fishAudioEnabled
        && isDeepStrictEqual({...config, fishAudioEnabled: next.fishAudioEnabled}, next);
      const nextCatalog = onlyFishSwitch ? catalog : createVoiceCatalog(await getVoices(next));
      if (closed) return;
      validateVoices(next, nextCatalog);
      if (await signature(path) !== current || closed) throw new Error('配置已变更，请重试');
      state.syncRules(nextRules, localDate(now()));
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
    const source = sourceForVoice(voice);
    const name = providers[source]?.name ?? (source === 'edge' ? 'Microsoft Edge' : '系统');
    if (voiceDisabled(rules, voice)) throw new Error(`${name} 已关闭`);
    const allowed = source === 'fish' ? rules.allowFishAudioVoiceCommands : rules.voiceCommandProviders.includes(source);
    if (!allowed) throw new Error(`已关闭通过 /voice 切换 ${name} 音色`);
    assertVoiceUnlocked(rules, author);
    let nextCatalog = catalog;
    if (source === 'edge' && !nextCatalog.has(voice)) {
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
    const audioBackup = state.migrateAudioSettings({keepConfig: keepLegacyAudioConfig});
    if (audioBackup) log(`已将音色库与播放音量迁移至 SQLite，原配置备份于 ${audioBackup}`);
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
