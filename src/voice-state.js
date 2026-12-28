import {createHash, randomUUID} from 'node:crypto';
import {readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {userSettings, validateConfig} from './config.js';
import {LocalizedError} from './localized-error.js';

export function voiceDatabasePath(configPath) {
  return configPath.replace(/\.json$/iu, '') + '.sqlite3';
}

export function localDate(date) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function assertVoiceUnlocked(rules, author) {
  if (userSettings(rules, author)?.voice !== undefined) {
    throw new LocalizedError(`The voice for “${author}” is locked in the configuration.`, `${author} 的音色已由配置锁定`);
  }
}

function quota(config, author) {
  const override = userSettings(config, author)?.dailyVoiceChangeLimit;
  return {limit: override ?? config.default.dailyVoiceChangeLimit, inherited: Number(override === undefined)};
}

const selectViewers = 'SELECT * FROM viewer_voices';

function replaceConfig(path, raw, input) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, JSON.stringify(input, null, 2) + '\n', {flag: 'wx', mode: statSync(path).mode});
    if (readFileSync(path, 'utf8') !== raw) throw new Error('配置在迁移期间已变更，请重新运行迁移');
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, {force: true});
  }
}

const settingsFromConfig = config => ({fishAudioVoices: config.fishAudioVoices, playbackGains: config.default.playbackGains});
function settingsRevision({fishAudioVoices, playbackGains}) {
  const values = [Object.entries(fishAudioVoices).sort(), Object.entries(playbackGains).sort()];
  return createHash('sha256').update(JSON.stringify(values)).digest('hex');
}

function usageToday(row, date, limit, inherited) {
  return row?.usage_date === date && row.daily_limit === limit && row.inherited === inherited ? row.used : 0;
}

export function readViewerVoiceState(configPath, rules, date = localDate(new Date())) {
  const databasePath = voiceDatabasePath(realpathSync(configPath));
  let db;
  try {
    db = new DatabaseSync(realpathSync(databasePath), {readOnly: true});
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }

  try {
    db.exec('PRAGMA busy_timeout = 1000');
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'viewer_voices'").get()) return {};
    return Object.fromEntries(db.prepare(selectViewers).all().map(row => {
      const {limit, inherited} = quota(rules, row.author);
      return [row.author, {voice: row.voice, usedToday: usageToday(row, date, limit, inherited), limit}];
    }));
  } finally {
    db.close();
  }
}

export function openVoiceState(configPath) {
  const path = realpathSync(configPath);
  const databasePath = voiceDatabasePath(path);
  const db = new DatabaseSync(databasePath);
  try {
    db.exec(`PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS viewer_voices (
        author TEXT PRIMARY KEY NOT NULL, voice TEXT, usage_date TEXT NOT NULL,
        used INTEGER NOT NULL CHECK (used >= 0), daily_limit INTEGER NOT NULL CHECK (used <= daily_limit),
        inherited INTEGER NOT NULL CHECK (inherited IN (0, 1))
      ) STRICT;
      CREATE TABLE IF NOT EXISTS voice_library (
        source TEXT NOT NULL, model_id TEXT NOT NULL, display_name TEXT NOT NULL,
        PRIMARY KEY (source, model_id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS playback_gains (
        source TEXT PRIMARY KEY NOT NULL, gain REAL NOT NULL CHECK (gain >= 0 AND gain <= 2)
      ) STRICT`);
    const all = db.prepare(selectViewers);
    const one = db.prepare('SELECT * FROM viewer_voices WHERE author = ?');
    const insert = db.prepare('INSERT INTO viewer_voices (author, voice, usage_date, used, daily_limit, inherited) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(author) DO NOTHING');
    const setVoice = db.prepare(`INSERT INTO viewer_voices (author, voice, usage_date, used, daily_limit, inherited)
      VALUES (?, ?, ?, 0, ?, ?) ON CONFLICT(author) DO UPDATE SET voice = excluded.voice
      WHERE viewer_voices.voice IS NOT excluded.voice`);
    const update = db.prepare('UPDATE viewer_voices SET voice = ?, usage_date = ?, used = ?, daily_limit = ?, inherited = ? WHERE author = ?');
    const reset = db.prepare('UPDATE viewer_voices SET used = 0, daily_limit = ?, inherited = ? WHERE author = ?');
    const version = db.prepare('PRAGMA data_version');
    const audioRows = db.prepare(`
      SELECT COUNT(*) AS count, json_group_object(source, gain ORDER BY source) AS gains,
        (SELECT json_group_object(model_id, display_name ORDER BY model_id)
         FROM voice_library WHERE source = 'fish') AS voices
      FROM playback_gains`);
    const addModel = db.prepare("INSERT INTO voice_library (source, model_id, display_name) VALUES ('fish', ?, ?)");
    const setGain = db.prepare(`
      INSERT INTO playback_gains (source, gain) VALUES (?, ?) ON CONFLICT(source) DO UPDATE SET gain = excluded.gain`);

    function transaction(operation) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = operation();
        db.exec('COMMIT');
        return result;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }

    function readAudioSettings() {
      const {count, voices, gains} = audioRows.get();
      if (count) return {fishAudioVoices: JSON.parse(voices), playbackGains: JSON.parse(gains)};
    }

    function writeAudioSettings({fishAudioVoices, playbackGains}) {
      db.exec("DELETE FROM voice_library WHERE source = 'fish'");
      for (const [id, name] of Object.entries(fishAudioVoices)) addModel.run(id, name);
      for (const [source, gain] of Object.entries(playbackGains)) setGain.run(source, gain);
    }

    function audioSettings(rules) {
      const settings = readAudioSettings() ?? settingsFromConfig(rules);
      return {...settings, revision: settingsRevision(settings)};
    }

    function saveAudioSettings(rules, settings, revision) {
      return transaction(() => {
        if (audioSettings(rules).revision !== revision) return;
        writeAudioSettings(settings);
        return audioSettings(rules);
      });
    }

    function migrateAudioSettings({keepConfig = false} = {}) {
      const raw = readFileSync(path, 'utf8');
      const input = JSON.parse(raw);
      if (!Object.hasOwn(input, 'fishAudioVoices') && !Object.hasOwn(input.default ?? {}, 'playbackGains')) return;
      const settings = settingsFromConfig(validateConfig(input));
      transaction(() => {
        if (!readAudioSettings()) writeAudioSettings(settings);
      });
      if (keepConfig) return;
      const backup = path + '.before-sqlite-' + randomUUID() + '.bak';
      writeFileSync(backup, raw, {flag: 'wx', mode: 0o600});
      delete input.fishAudioVoices;
      if (input.default) delete input.default.playbackGains;
      replaceConfig(path, raw, input);
      return backup;
    }

    function withAudioSettings(rules, {fishAudioVoices, playbackGains} = audioSettings(rules)) {
      return {...rules, fishAudioVoices, default: {...rules.default, playbackGains}};
    }

    function migrate({importInitialVoices = false} = {}) {
      const raw = readFileSync(path, 'utf8');
      const input = JSON.parse(raw);
      const rules = validateConfig(input);
      const legacy = Object.entries(input.users ?? {}).filter(([, viewer]) =>
        viewer.voiceChangeUsage || (importInitialVoices && viewer.voice));
      if (!legacy.length) return {migrated: 0, databasePath};
      const backup = path + '.before-sqlite-' + randomUUID() + '.bak';
      writeFileSync(backup, raw, {flag: 'wx', mode: 0o600});
      transaction(() => {
        const fillMissing = db.prepare('UPDATE viewer_voices SET voice = ? WHERE author = ? AND voice IS NULL');
        const today = localDate(new Date());
        for (const [author, viewer] of legacy) {
          const {voice, voiceChangeUsage: usage, ...remaining} = viewer;
          if (usage) {
            insert.run(author, voice ?? null, usage.date, usage.count, usage.limit, Number(usage.inherited));
          } else {
            const {limit, inherited} = quota(rules, author);
            insert.run(author, voice, today, 0, limit, inherited);
            // A legacy row can hold usage alone. Preserve its quota and any newer live choice.
            fillMissing.run(voice, author);
          }
          if (Object.keys(remaining).length) input.users[author] = remaining;
          else delete input.users[author];
        }
      });
      // Commit the import first. A retry after an interrupted cleanup preserves newer SQLite choices.
      replaceConfig(path, raw, input);
      return {migrated: legacy.length, databasePath, backup};
    }

    function effectiveConfig(rules) {
      const users = {...rules.users};
      for (const row of all.all()) {
        const viewer = {...userSettings(rules, row.author), voiceChangeUsage: {
          date: row.usage_date, count: row.used, limit: row.daily_limit, inherited: Boolean(row.inherited),
        }};
        if (viewer.voice === undefined && row.voice !== null) viewer.voice = row.voice;
        Object.defineProperty(users, row.author, {value: viewer, enumerable: true, configurable: true});
      }
      return withAudioSettings({...rules, users});
    }

    function syncRules(rules, date) {
      transaction(() => {
        for (const [author, viewer] of Object.entries(rules.users)) {
          if (viewer.voice === undefined) continue;
          const {limit, inherited} = quota(rules, author);
          setVoice.run(author, viewer.voice, date, limit, inherited);
        }
        for (const row of all.all()) {
          const {limit, inherited} = quota(rules, row.author);
          if (limit !== row.daily_limit || inherited !== row.inherited) reset.run(limit, inherited, row.author);
        }
      });
    }

    function saveSettings(rules, changes, audio, saveRules) {
      const date = localDate(new Date());
      return transaction(() => {
        if (audio && audioSettings(rules).revision !== audio.revision) return 'audio';
        for (const [author, {voice, previous}] of Object.entries(changes)) {
          assertVoiceUnlocked(rules, author);
          const current = one.get(author)?.voice ?? null;
          if (current !== previous && current !== voice) return 'viewer';
        }
        if (audio) writeAudioSettings(audio);
        for (const [author, {voice}] of Object.entries(changes)) {
          const {limit, inherited} = quota(rules, author);
          setVoice.run(author, voice, date, limit, inherited);
        }
        saveRules();
      });
    }

    function changeVoice(author, voice, {rules, catalog, date, byOwner}) {
      transaction(() => {
        assertVoiceUnlocked(rules, author);
        const row = one.get(author);
        const {limit, inherited} = quota(rules, author);
        const used = usageToday(row, date, limit, inherited);
        if (!byOwner && used >= limit) throw new Error(`${author} 今天的音色修改次数已达上限（${limit} 次）`);
        const previous = row?.voice;
        if (previous && catalog.get(previous) === catalog.get(voice)) throw new Error(`${author} 已在使用该音色`);
        const count = used + (byOwner ? 0 : 1);
        if (row) update.run(voice, date, count, limit, inherited, author);
        else insert.run(author, voice, date, count, limit, inherited);
      });
    }

    return {migrate, migrateAudioSettings, audioSettings, saveAudioSettings, withAudioSettings, effectiveConfig, syncRules, changeVoice, saveSettings,
      version: () => version.get().data_version, close: () => db.close()};
  } catch (error) {
    db.close();
    throw error;
  }
}
