import {closeSync, openSync, realpathSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {Command, readEvent} from './messages.js';
import {profileWriter} from './profiles.js';

// Keep frequent writes out of the voice database. Its data_version triggers settings reloads.
export function historyPath(path) {
  return realpathSync(path).replace(/\.json$/iu, '') + '.history.sqlite3';
}

export const historyTypes = ['text', 'superChat', 'paidGift', 'freeGift', 'member', 'enter', 'follow', 'like', 'share', 'system'];
const pageSize = 50;

export function openHistory(path, warn = console.warn) {
  let db;
  let insert;
  let saveProfile;
  try {
    const file = historyPath(path);
    closeSync(openSync(file, 'a', 0o600));
    db = new DatabaseSync(file);
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS history (
        id INTEGER PRIMARY KEY, time INTEGER NOT NULL, type TEXT NOT NULL,
        room INTEGER, author TEXT NOT NULL, content TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS history_time ON history(time);
      CREATE INDEX IF NOT EXISTS history_type_time ON history(type, time);
    `);
    saveProfile = profileWriter(db);
    insert = db.prepare('INSERT INTO history (time, type, room, author, content) VALUES (?, ?, ?, ?, ?)');
  } catch (error) {
    db?.close();
    warn(`无法打开运行日志，语音播报继续运行：${error.message}`);
    return;
  }

  function write(time, type, room, author, content) {
    try {
      insert.run(time, type, room, author, content);
    } catch (error) {
      warn(`无法写入运行日志：${error.message}`);
    }
  }

  return {
    system(code) { write(Date.now(), 'system', null, '', code); },
    speechFailed(error, {author, roomId, originalContent, text}) {
      const details = {code: 'speechFailed', reason: error.message, reasonEn: error.english, message: originalContent ?? text};
      write(Date.now(), 'system', Number.isSafeInteger(roomId) ? roomId : null,
        typeof author === 'string' ? author : '', JSON.stringify(details));
    },
    message(message, config) {
      if (message?.cmd === Command.PROFILE) {
        const {data, extra} = message;
        if (extra?.isFromPlugin || (config.roomIds.length && !config.roomIds.includes(extra?.roomId))) return;
        if (typeof data?.authorName === 'string' && data.authorName.trim()) saveProfile(data.authorName, message);
        return;
      }
      const incoming = readEvent(message, config);
      if (!incoming || typeof incoming.author !== 'string' || !incoming.author.trim()) return;
      const {event, author} = incoming;
      const {data, extra} = message;
      const seconds = event === 'text' ? data[1] : data.timestamp;
      const time = Number.isSafeInteger(seconds) && seconds > 0 && seconds < 1e11 ? seconds * 1000 : Date.now();
      let content = incoming.content ?? '';
      if (event === 'paidGift' || event === 'freeGift') {
        if (typeof data.giftName !== 'string') return;
        content = `${data.giftName} × ${Number.isSafeInteger(data.num) ? data.num : 1}`;
      } else if (event === 'member') {
        const rank = data.privilegeType;
        content = Number.isInteger(rank) && rank >= 1 && rank <= 3 ? ['总督', '提督', '舰长'][rank - 1] : '大航海';
      } else if (event === 'superChat' && Number.isFinite(data.price)) {
        content = `¥${data.price} · ${content}`;
      }
      write(time, event, Number.isSafeInteger(extra?.roomId) ? extra.roomId : null, author, content);
      saveProfile(author, message);
    },
    close() { db.close(); },
  };
}

export function readHistory(path, {type, from, until, query, before}) {
  let db;
  try {
    db = new DatabaseSync(realpathSync(historyPath(path)), {readOnly: true});
  } catch (error) {
    if (error.code === 'ENOENT') return {entries: [], more: false};
    throw error;
  }
  try {
    const filters = [];
    const args = [];
    if (type) { filters.push('type = ?'); args.push(type); }
    if (from !== undefined) { filters.push('time >= ?'); args.push(from); }
    if (until !== undefined) { filters.push('time < ?'); args.push(until); }
    if (before) {
      // Many messages can share one SDK timestamp. Use the row ID as the tie-breaker.
      filters.push('(time, id) < (?, ?)');
      args.push(before.time, before.id);
    }
    if (query) {
      // Search the actual message and diagnostics, including quotes and line breaks escaped in JSON.
      filters.push(`(instr(lower(author), lower(?)) OR CASE
        WHEN type = 'system' AND json_valid(content) THEN
          EXISTS (SELECT 1 FROM json_each(history.content) WHERE instr(lower(value), lower(?)))
        ELSE instr(lower(content), lower(?)) END)`);
      args.push(query, query, query);
    }
    const where = filters.length ? 'WHERE ' + filters.join(' AND ') : '';
    const entries = db.prepare(`SELECT * FROM history ${where} ORDER BY time DESC, id DESC LIMIT ?`).all(...args, pageSize + 1);
    const page = entries.slice(0, pageSize);
    for (const entry of page) {
      // Older system entries only store the event code.
      if (entry.type === 'system' && entry.content.startsWith('{')) {
        const {code, ...details} = JSON.parse(entry.content);
        entry.content = code;
        entry.details = details;
      }
    }
    return {entries: page, more: entries.length > pageSize};
  } finally {
    db.close();
  }
}
