import assert from 'node:assert/strict';
import {once} from 'node:events';
import {access, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout} from 'node:timers/promises';
import {createUiApi} from '../src/ui-api.js';
import {localDate, openVoiceState, voiceDatabasePath} from '../src/voice-state.js';
import {createVoiceCatalog} from '../src/voice-selection.js';
import {loadConfig} from '../src/config.js';
import {watchConfig} from '../src/watch-config.js';

const voices = [
  {name: 'Tingting', identifier: 'zh-voice', languageCode: 'zh_CN'},
  {name: 'Alice', identifier: 'en-voice', languageCode: 'en_US'},
  {name: '晓晓', identifier: 'edge:zh-CN-XiaoxiaoNeural', engine: 'edge'},
];

async function setup(t, input, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'blivechat-say-ui-'));
  const path = join(directory, 'config.json');
  await writeFile(path, JSON.stringify(input));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const handler = createUiApi(path, {platform: 'darwin', configured: async () => voices, ...options});
  const server = createServer((request, response) => void handler(request, response, () => response.end()));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/`;
  return {path, api: async (endpoint, method = 'GET', data) => {
    const response = await fetch(base + endpoint, {method, headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)});
    return {status: response.status, data: await response.json()};
  }};
}

test('validates and atomically saves UI changes for a running plugin without overwriting a newer edit', async t => {
  const {path, api} = await setup(t, {templates: {like: ''}, ignoredUsers: ['Bob']});
  const settings = await watchConfig({path, intervalMs: 15, getVoices: async () => voices, log() {}});
  t.after(() => settings.close());
  const {data: state} = await api('settings');
  assert.equal(state.config.events.like, false);
  state.config.default.voice = 'missing-voice';
  assert.equal((await api('settings', 'PUT', state)).status, 400);
  assert.equal((await api('settings')).data.revision, state.revision);

  state.config.default.voice = 'zh-voice';
  state.config.events.enter = false;
  state.config.users = {Alice: {voice: 'en-voice', spokenName: '艾莉丝'}};
  const saved = await api('settings', 'PUT', state);
  assert.equal(saved.status, 200);
  for (let i = 0; i < 40 && settings.config.events.enter; i++) await setTimeout(15);
  assert.equal(settings.config.events.enter, false);
  assert.equal(settings.config.users.Alice.voice, 'en-voice');
  assert.deepEqual(settings.config.ignoredUsers, ['Bob']);

  const changed = {...saved.data.config, ignoredUsers: ['Charlie']};
  await writeFile(path, JSON.stringify(changed));
  const stale = await api('settings', 'PUT', saved.data);
  assert.equal(stale.status, 409);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), changed);
});

test('lists each voice source and previews unsaved options with the selected voice', async t => {
  const calls = [];
  const {api, path} = await setup(t, {}, {
    list: async source => voices.filter(voice => (voice.engine === 'edge') === (source === 'edge')),
    play: async (...args) => { calls.push(args); },
  });
  assert.equal((await api('voices')).data.length, 2);
  assert.equal((await api('voices?source=edge')).data[0].identifier, 'edge:zh-CN-XiaoxiaoNeural');
  const preview = await api('preview', 'POST', {text: 'abc', settings: {default: {voice: 'zh-voice', rate: 120, replacements: {abc: 'hello'}}}});
  assert.equal(preview.status, 200);
  assert.deepEqual(calls, [['hello', {skipRunningCheck: true, voice: 'zh-voice', rate: 120}]]);
  assert.equal(await readFile(path, 'utf8'), '{}');
});

test('reads committed viewer choices and daily usage without creating or saving runtime state in JSON', async t => {
  const {path, api} = await setup(t, {users: {Alice: {spokenName: '艾莉丝'}}});
  assert.deepEqual((await api('viewer-state')).data, {});
  await assert.rejects(access(voiceDatabasePath(path)), {code: 'ENOENT'});
  const date = localDate(new Date());
  const state = openVoiceState(path);
  t.after(() => state.close());
  const rules = await loadConfig(path);
  const catalog = createVoiceCatalog(voices);

  const {data: before} = await api('settings');
  state.changeVoice('Guest', 'en-voice', {rules, catalog, date});
  state.changeVoice('Alice', 'zh-voice', {rules, catalog, date});
  state.changeVoice('__proto__', 'en-voice', {rules, catalog, date: '2000-01-01'});
  const {data: viewers} = await api('viewer-state');
  assert.deepEqual(viewers.Guest, {voice: 'en-voice', usedToday: 1, limit: 3});
  assert.deepEqual(viewers.Alice, {voice: 'zh-voice', usedToday: 1, limit: 3});
  assert.deepEqual(viewers.__proto__, {voice: 'en-voice', usedToday: 0, limit: 3});

  before.config.events.like = false;
  assert.equal((await api('settings', 'PUT', before)).status, 200);
  const persisted = JSON.parse(await readFile(path, 'utf8'));
  assert.deepEqual(persisted.users, {Alice: {spokenName: '艾莉丝'}});
  assert.deepEqual((await api('viewer-state')).data.Guest, viewers.Guest);
});
