import {existsSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {Command} from './messages.js';

export function avatarUrl(value) {
  if (typeof value !== 'string' || value.length > 512) return null;
  // The host may omit the protocol or substitute a generated avatar.
  const match = /^(?:https?:)?\/\/(i\d+\.hdslb\.com\/bfs\/face\/[a-z\d_-]+\.(?:jpe?g|png|gif|webp))(?:[@?].*)?$/iu.exec(value);
  return match ? 'https://' + match[1] : null;
}

export function profileWriter(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS viewer_profiles (
    author TEXT PRIMARY KEY, uid TEXT, avatar TEXT, image BLOB, mime TEXT
  ) STRICT`);
  const save = db.prepare(`INSERT INTO viewer_profiles (author, uid, avatar) VALUES (?, ?, ?)
    ON CONFLICT(author) DO UPDATE SET
      uid = coalesce(excluded.uid, uid),
      avatar = CASE WHEN excluded.uid <> uid THEN excluded.avatar ELSE coalesce(excluded.avatar, avatar) END,
      image = CASE WHEN excluded.uid <> uid THEN NULL
                   WHEN excluded.avatar IS NULL OR excluded.avatar = avatar THEN image END
    WHERE (excluded.uid IS NOT NULL AND excluded.uid IS NOT uid)
       OR (excluded.avatar IS NOT NULL AND excluded.avatar IS NOT avatar)`);
  return (author, {cmd, data, extra}) => {
    const chat = cmd === Command.TEXT;
    const avatar = avatarUrl(chat ? data[0] : data.avatarUrl);
    // RoomKeyType.ROOM_ID = 1. Identity-code rooms use opaque Open IDs, even if numeric.
    // The web SDK substitutes the display name for a missing UID.
    const id = data.bilibiliUid ?? (extra?.roomKey?.type === 1 ? (chat ? data[16] : data.uid) : null);
    const uid = typeof id === 'string' && /^[1-9]\d{0,19}$/u.test(id) && id !== author ? id : null;
    if (avatar || uid) save.run(author, uid, avatar);
  };
}

export function readProfiles(file, names) {
  if (!existsSync(file)) return {};
  const db = new DatabaseSync(file, {readOnly: true});
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'viewer_profiles'").get()) return {};
    const rows = db.prepare('SELECT author, uid, avatar FROM viewer_profiles WHERE author IN (SELECT value FROM json_each(?))')
      .all(JSON.stringify(names));
    return Object.fromEntries(rows.map(({author, uid, avatar}) => [author, {uid, avatar}]));
  } finally {
    db.close();
  }
}

async function downloadAvatar(url, fetchImage) {
  if (!url) return;
  const response = await fetchImage(url, {redirect: 'error', signal: AbortSignal.timeout(5000)});
  const mime = response.headers.get('content-type')?.split(';')[0];
  const maxBytes = 2 * 1024 * 1024;
  if (!response.ok || !['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime)
    || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    return;
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > maxBytes) return;
    chunks.push(chunk);
  }
  if (size) return {image: Buffer.concat(chunks), mime};
}

// A manually bound account may not have appeared in chat yet. Use the host's UID lookup.
export async function accountAvatar(uid, fetchImage = fetch, port = process.env.BLC_PORT) {
  if (!/^\d+$/u.test(port) || !/^[1-9]\d{0,19}$/u.test(uid)) return;
  const response = await fetchImage(`http://127.0.0.1:${port}/api/avatar_url?uid=${uid}`,
    {redirect: 'error', signal: AbortSignal.timeout(5000)});
  if (response.ok) return downloadAvatar(avatarUrl((await response.json()).avatarUrl), fetchImage);
}

// Cache only images requested by the console. Never fetch an arbitrary URL from an API parameter.
export async function viewerAvatar(file, author, fetchImage = fetch) {
  if (!existsSync(file)) return;
  const db = new DatabaseSync(file);
  try {
    const row = db.prepare('SELECT avatar, image, mime FROM viewer_profiles WHERE author = ?').get(author);
    if (!row?.avatar) return;
    if (row.image) return row;
    const picture = await downloadAvatar(avatarUrl(row.avatar), fetchImage);
    if (!picture) return;
    db.prepare('UPDATE viewer_profiles SET image = ?, mime = ? WHERE author = ? AND avatar = ?')
      .run(picture.image, picture.mime, author, row.avatar);
    return picture;
  } finally {
    db.close();
  }
}
