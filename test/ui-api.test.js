import assert from 'node:assert/strict';
import {once} from 'node:events';
import {access, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {setTimeout} from 'node:timers/promises';
import {accountAvatar, avatarUrl} from '../src/profiles.js';
import {openHistory} from '../src/history.js';
import {LocalizedError} from '../src/localized-error.js';
import {Command} from '../src/messages.js';
import {createUiApi} from '../src/ui-api.js';
import {localDate, openVoiceState, voiceDatabasePath} from '../src/voice-state.js';
import {createVoiceCatalog} from '../src/voice-selection.js';
import {loadConfig, speechOptions} from '../src/config.js';
import {watchConfig} from '../src/watch-config.js';
import {providerVoices} from '../src/providers.js';
import {listVoices} from '../src/voice-service.js';
import {fishVoice} from '../src/fish-audio.js';
import {settingsUpdate, toConfig, toDraft} from '../ui/src/settings.ts';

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
  return {path, base, api: async (endpoint, method = 'GET', data) => {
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
  assert.equal(state.config.events.share, false);
  assert.equal(state.config.allowFishAudioVoiceCommands, false);
  assert.equal(state.config.fishAudioTimeoutSeconds, 60);
  state.config.default.voice = 'missing-voice';
  const unavailable = await api('settings', 'PUT', state);
  assert.equal(unavailable.status, 400);
  assert.match(unavailable.data.error, /Default voice “missing-voice” is unavailable/u);
  assert.match(unavailable.data.errorZh, /默认音色「missing-voice」不可用/u);
  assert.equal((await api('settings')).data.revision, state.revision);

  state.config.default.voice = 'zh-voice';
  state.config.events.enter = false;
  state.config.events.share = true;
  state.config.allowFishAudioVoiceCommands = true;
  state.config.fishAudioTimeoutSeconds = 75;
  state.config.users = {Alice: {voice: 'en-voice', spokenName: '艾莉丝', chatBodyOnly: true}};
  const saved = await api('settings', 'PUT', state);
  assert.equal(saved.status, 200);
  for (let i = 0; i < 40 && settings.config.events.enter; i++) await setTimeout(15);
  assert.equal(settings.config.events.enter, false);
  assert.equal(settings.config.events.share, true);
  assert.equal(settings.config.allowFishAudioVoiceCommands, true);
  assert.equal(settings.config.fishAudioTimeoutSeconds, 75);
  assert.equal(settings.config.users.Alice.voice, 'en-voice');
  assert.equal(settings.config.users.Alice.chatBodyOnly, true);
  assert.deepEqual(settings.config.ignoredUsers, ['Bob']);

  const changed = {...saved.data.config, ignoredUsers: ['Charlie']};
  await writeFile(path, JSON.stringify(changed));
  const stale = await api('settings', 'PUT', saved.data);
  assert.equal(stale.status, 409);
  assert.match(stale.data.error, /Reload before saving/u);
  assert.match(stale.data.errorZh, /重新载入配置/u);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), changed);
});

test('lists each voice source and previews unsaved options with the selected voice', async t => {
  const calls = [];
  const {api, path} = await setup(t, {}, {
    list: async source => source === 'fish' ? listVoices(source)
      : voices.filter(voice => (voice.engine === 'edge') === (source === 'edge')),
    play: async (...args) => { calls.push(args); },
  });
  assert.equal((await api('voices')).data.length, 2);
  assert.equal((await api('voices?source=edge')).data[0].identifier, 'edge:zh-CN-XiaoxiaoNeural');
  assert.equal((await api('voices?source=fish')).data[0].identifier, 'fish:default');
  const preview = await api('preview', 'POST', {text: 'abc', settings: {default: {voice: 'zh-voice', rate: 120, replacements: {abc: 'hello'}}}});
  assert.equal(preview.status, 200);
  assert.deepEqual(calls, [['hello', {skipRunningCheck: true, voice: 'zh-voice', rate: 120}]]);
  assert.equal(await readFile(path, 'utf8'), '{}');
});

test('previews an unsaved viewer gain and reloads it without locking their chosen voice', async t => {
  const calls = [];
  const {api, path} = await setup(t, {}, {
    platform: 'win32', play: (text, {voice, volume}) => calls.push([text, voice, volume]),
  });
  const plugin = await watchConfig({path, getVoices: async () => voices, intervalMs: 15, log() {}});
  t.after(() => plugin.close());
  await plugin.setUserVoice('Alice', 'en-voice');
  const {data: state} = await api('settings');
  const settings = {users: {Alice: {voice: 'en-voice', playbackGain: 0.65}}};
  assert.equal((await api('preview', 'POST', {text: 'Hello', author: 'Alice', settings})).status, 200);
  assert.deepEqual(calls, [['Hello', 'en-voice', 65]]);
  assert.equal(await readFile(path, 'utf8'), '{}');

  state.config.users.Alice = {playbackGain: 0.65};
  assert.equal((await api('settings', 'PUT', state)).status, 200);
  for (let i = 0; i < 40 && !plugin.config.users.Alice.playbackGain; i++) await setTimeout(15);
  assert.equal(plugin.config.users.Alice.playbackGain, 0.65);
  assert.equal(plugin.config.users.Alice.voice, 'en-voice');
  await plugin.setUserVoice('Alice', 'zh-voice');
  assert.equal(plugin.config.users.Alice.playbackGain, 0.65);
  assert.deepEqual((await api('settings')).data.config.users.Alice, {playbackGain: 0.65});
});

test('the Fish switch saves only its flag and prevents stale tabs and chat commands from using Fish', async t => {
  const id = 'a'.repeat(32);
  const voice = 'fish:' + id;
  const settings = {default: {voice: 'zh-voice'}, users: {Alice: {voice}}, allowFishAudioVoiceCommands: true};
  const configured = async () => [...voices, fishVoice(voice)];
  const calls = [];
  const {path, api} = await setup(t, settings, {configured, lookupFish: () => 'Studio',
    play: (text, options) => calls.push(options.voice)});
  const getVoices = t.mock.fn(configured);
  const plugin = await watchConfig({path, getVoices, intervalMs: 15, log() {}});
  t.after(() => plugin.close());
  await plugin.setUserVoice('Bob', voice);
  const {data: initial} = await api('settings');
  assert.equal(initial.config.fishAudioEnabled, true);
  const toggle = (enabled, revision = initial.revision) => api('fish-audio', 'PUT', {enabled, revision});
  for (const invalid of [undefined, 0, 'false']) assert.equal((await toggle(invalid)).status, 400);
  const off = await toggle(false);
  assert.equal(off.status, 200);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), {...settings, fishAudioEnabled: false});
  assert.equal((await toggle(true)).status, 409);
  for (let i = 0; i < 40 && plugin.config.fishAudioEnabled; i++) await setTimeout(15);
  assert.equal(plugin.config.fishAudioEnabled, false);
  for (const author of ['Alice', 'Bob']) assert.equal(speechOptions(plugin.config, {author}).voice, 'zh-voice');
  await assert.rejects(plugin.setUserVoice('Bob', voice), /Fish Audio 已关闭/u);
  assert.equal((await api('fish-model?id=' + id)).status, 409);
  const preview = await api('preview', 'POST', {settings: initial.config, author: 'Alice', text: 'test'});
  assert.equal(preview.status, 200);
  assert.deepEqual(calls, ['zh-voice']);
  assert.equal((await toggle(true, off.data.revision)).status, 200);
  for (let i = 0; i < 40 && !plugin.config.fishAudioEnabled; i++) await setTimeout(15);
  assert.equal(plugin.config.fishAudioEnabled, true);
  assert.equal(getVoices.mock.callCount(), 1);
  for (const author of ['Alice', 'Bob']) assert.equal(speechOptions(plugin.config, {author}).voice, voice);
  assert.equal(plugin.config.users.Bob.voiceChangeUsage.count, 1);
  assert.equal((await api('fish-model?id=' + id)).data.title, 'Studio');
});

test('one save applies edited rules, viewer voices, library and volume, without rewriting JSON for audio alone', async t => {
  const configured = t.mock.fn(async config => [
    ...voices, ...Object.keys(config.fishAudioVoices).map(id => fishVoice('fish:' + id)),
  ]);
  const {api, path} = await setup(t, {maxAgeSeconds: 45}, {configured});
  const {data: initial} = await api('settings');
  const id = 'a'.repeat(32);
  const draft = toDraft(initial.config);
  draft.fishAudioVoices[id] = 'Studio';
  draft.default.playbackGains.fish = 0.75;
  draft.default.voice = 'fish:' + id;
  draft.voiceChanges.Alice = {voice: 'fish:' + id, previous: null};
  const save = snapshot => api('settings', 'PUT', settingsUpdate(draft, snapshot, true));
  const saved = await save(initial);
  assert.equal(saved.status, 200);
  assert.equal(saved.data.viewerState.Alice.voice, 'fish:' + id);
  assert.deepEqual(saved.data.config, toConfig(draft));
  const file = await readFile(path, 'utf8');
  const stored = JSON.parse(file);
  assert.equal(stored.default.voice, 'fish:' + id);
  assert.equal(stored.default.playbackGains, undefined);
  assert.equal(stored.fishAudioVoices, undefined);

  draft.voiceChanges = {};
  draft.default.playbackGains.fish = 1.5;
  const audioOnly = await save(saved.data);
  assert.equal(audioOnly.status, 200);
  assert.equal(configured.mock.callCount(), 1);
  assert.equal(audioOnly.data.revision, saved.data.revision);
  assert.notEqual(audioOnly.data.audioRevision, saved.data.audioRevision);
  assert.equal(await readFile(path, 'utf8'), file);
  assert.deepEqual((await api('settings')).data.config, toConfig(draft));

  // A rules-only edit in a second tab must preserve the newer gain.
  const olderDraft = toDraft(saved.data.config);
  olderDraft.maxAgeSeconds = 90;
  const rulesOnly = await api('settings', 'PUT', settingsUpdate(olderDraft, saved.data, false));
  assert.equal(rulesOnly.status, 200);
  assert.equal(rulesOnly.data.config.default.playbackGains.fish, 1.5);
  assert.equal(rulesOnly.data.config.maxAgeSeconds, 90);
});

test('invalid or conflicting edits leave every section of a combined save untouched', async t => {
  const {path, api} = await setup(t, {});
  const {data: initial} = await api('settings');
  const audio = {revision: initial.audioRevision, fishAudioVoices: {}, playbackGains: {fish: 1.5}};
  const change = {previous: null, voice: 'en-voice'};
  const save = (config, volume = audio, viewer = change) => api('settings', 'PUT', {
    revision: initial.revision, config, audio: volume, voiceChanges: {Alice: viewer},
  });
  const rules = {maxAgeSeconds: 75};
  assert.equal((await save({maxAgeSeconds: 0})).status, 400);
  assert.equal((await save(rules, {...audio, playbackGains: {fish: 3}})).status, 400);
  assert.equal((await save(rules, audio, {...change, previous: 'zh-voice'})).status, 409);
  assert.deepEqual((await api('settings')).data, initial);
  assert.equal((await api('audio-settings', 'PUT', {...audio, playbackGains: {fish: 0.5}})).status, 200);
  assert.equal((await save(rules)).status, 409);
  assert.equal(await readFile(path, 'utf8'), '{}');
  assert.deepEqual((await api('viewer-state')).data, {});
  assert.equal((await api('settings')).data.config.default.playbackGains.fish, 0.5);
});

test('saves and removes audio settings in SQLite and reloads them in the plugin', async t => {
  const id = '0123456789abcdef0123456789abcdef';
  const voice = `fish:${id}`;
  const input = {default: {voice}};
  const configured = async () => [...voices, fishVoice(voice)];
  const {api, path} = await setup(t, input, {configured, lookupFish: async id => `Voice ${id}`});
  const settings = await watchConfig({path, getVoices: configured, intervalMs: 15, log() {}});
  t.after(() => settings.close());
  assert.equal((await api('fish-model?id=bad')).status, 400);
  assert.deepEqual((await api('fish-model?id=' + id.toUpperCase())).data, {title: `Voice ${id}`});
  const {data: initial} = await api('settings');
  assert.deepEqual(initial.config.fishAudioVoices, {});
  const save = (revision, fishAudioVoices) => api('audio-settings', 'PUT', {
    revision, fishAudioVoices, playbackGains: {fish: 1.6},
  });
  for (const invalid of [{bad: 'Invalid ID'}, {[id]: 'One', [id.toUpperCase()]: 'Duplicate'}]) {
    assert.equal((await save(initial.audioRevision, invalid)).status, 400);
  }
  const added = await save(initial.audioRevision, {[id.toUpperCase()]: ' Studio '});
  assert.equal(added.status, 200);
  assert.deepEqual(added.data.fishAudioVoices, {[id]: 'Studio'});
  for (let i = 0; i < 40 && !settings.config.fishAudioVoices[id]; i++) await setTimeout(15);
  assert.deepEqual(settings.config.fishAudioVoices, {[id]: 'Studio'});
  assert.equal(settings.config.default.playbackGains.fish, 1.6);
  assert.equal((await save(initial.audioRevision, {})).status, 409);
  const removed = await save(added.data.revision, {});
  assert.equal(removed.status, 200);
  const {data: latest} = await api('settings');
  assert.deepEqual(latest.config.fishAudioVoices, {});
  assert.equal(latest.config.default.voice, voice);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), input);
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

test('UI voice changes use live preferences, preserve usage and allow language fallback and later commands', async t => {
  const input = {default: {voice: 'zh-voice'}, users: {Alice: {spokenName: '艾莉丝'}}};
  const {path, api} = await setup(t, input);
  const plugin = await watchConfig({path, getVoices: async () => voices, intervalMs: 15, log() {}});
  t.after(() => plugin.close());
  await plugin.setUserVoice('Alice', 'zh-voice');
  const {data: settings} = await api('settings');
  const save = (previous, voice) => api('settings', 'PUT', {...settings, voiceChanges: {Alice: {previous, voice}}});
  const saved = await save('zh-voice', 'en-voice');
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.data.viewerState.Alice, {voice: 'en-voice', usedToday: 1, limit: 3});
  assert.equal(await readFile(path, 'utf8'), JSON.stringify(input));
  for (let i = 0; i < 40 && plugin.config.users.Alice.voice !== 'en-voice'; i++) await setTimeout(15);
  const selected = language => speechOptions(plugin.config, {author: 'Alice', catalog: plugin.catalog, language}).voice;
  assert.equal(selected('en'), 'en-voice');
  assert.equal(selected('zh'), 'zh-voice');
  assert.equal(selected('fr'), 'zh-voice');
  await plugin.setUserVoice('Alice', 'zh-voice');
  assert.equal((await save('zh-voice', null)).status, 200);
  assert.deepEqual((await api('viewer-state')).data.Alice, {voice: null, usedToday: 2, limit: 3});
  await plugin.setUserVoice('Alice', 'en-voice');
  assert.equal((await save('en-voice', 'zh-voice')).data.viewerState.Alice.usedToday, 3);
});

test('saves unlocks and live edits together, rejecting conflicting or invalid batches without partial changes', async t => {
  const input = {users: {Alice: {voice: 'zh-voice', playbackGain: 0.8}}};
  const {path, api} = await setup(t, input);
  const {data: settings} = await api('settings');
  const save = changes => api('settings', 'PUT', {...settings, voiceChanges: changes});
  const alice = {previous: null, voice: 'en-voice'};
  assert.equal((await save({Alice: alice})).status, 400);
  delete settings.config.users.Alice.voice;
  for (const invalid of [null, {}, {previous: null, voice: ''}, {previous: null, voice: 'missing'}]) {
    assert.equal((await save({Alice: alice, Bob: invalid})).status, 400);
  }
  assert.equal((await save({Alice: alice, Bob: {previous: 'zh-voice', voice: 'en-voice'}})).status, 409);
  assert.deepEqual((await api('viewer-state')).data, {});
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), input);
  const saved = await save({Alice: alice, ['__proto__']: {previous: null, voice: 'zh-voice'}});
  assert.equal(saved.status, 200);
  assert.deepEqual((await loadConfig(path)).users, {Alice: {playbackGain: 0.8}});
  assert.equal(saved.data.viewerState.__proto__.voice, 'zh-voice');
  const plugin = await watchConfig({path, getVoices: async () => voices, log() {}});
  t.after(() => plugin.close());
  assert.equal(plugin.config.users.Alice.voice, 'en-voice');
  await plugin.setUserVoice('Alice', 'zh-voice');
});

test('keeps original messages across restarts and combines history filters independently of speech settings', async t => {
  const {path, api} = await setup(t, {roomIds: [42], events: {text: false}, ignoredUsers: ['Alice'],
    default: {replacements: {原文: '读音'}}});
  const config = await loadConfig(path);
  assert.deepEqual((await api('history')).data, {entries: [], more: false});
  const history = openHistory(path);
  const extra = {roomId: 42};
  const data = ['', 100, 'Alice', 0, '原文 %_ [doge]', 0, false, 1, false, true, 0, 'id', '', 0, {}, 0, 'private-id', '', false];
  const message = {cmd: Command.TEXT, data, extra};
  history.message(message, config);
  history.message({...message, extra: {roomId: 43}}, config);
  history.message({...message, extra: {...extra, isFromPlugin: true}}, config);
  history.message({...message, data: [...data.slice(0, 18), true]}, config);
  history.message({cmd: Command.FOLLOW, data: {authorName: 'Alice', timestamp: 101}, extra}, config);
  history.message({cmd: Command.GIFT, data: {authorName: 'Bob', timestamp: 102, giftName: '花', num: 2, totalCoin: 200}, extra}, config);
  history.close();

  const restarted = openHistory(path);
  t.after(() => restarted.close());
  restarted.system('connected');
  const {entries} = (await api('history')).data;
  assert.deepEqual(entries.map(entry => entry.type), ['system', 'paidGift', 'follow', 'text']);
  assert.equal(entries[1].content, '花 × 2');
  assert.deepEqual(entries[3], {id: 1, type: 'text', room: 42, time: 100000, author: 'Alice', content: data[4]});
  for (const filter of ['type=text&q=aliCe&from=100000&until=101000', 'q=%25_', 'q=原文', 'until=100001']) {
    assert.deepEqual((await api('history?' + filter)).data.entries, [entries[3]]);
  }
  assert.deepEqual((await api('history?from=100001&type=text')).data.entries, []);
  for (const invalid of ['from=abc', 'until=-3', 'from=2&until=1', 'type=unknown', 'beforeTime=1', 'beforeId=0&beforeTime=1']) {
    assert.equal((await api('history?' + invalid)).status, 400);
  }
});

test('system history keeps searchable failure details alongside legacy entries', async t => {
  const {path, api} = await setup(t, {});
  const history = openHistory(path);
  history.system('speechFailed');
  const message = '原文 "GG"';
  const reason = 'Fish Audio 合成超时（60 秒）';
  const reasonEn = 'Fish Audio synthesis timed out after 60 s.';
  history.speechFailed(new LocalizedError(reasonEn, reason, {cause: new Error('private')}),
    {author: 'Alice', roomId: 42, originalContent: message, text: 'Alice说，读音'});
  history.speechFailed(new Error('device unavailable'), {author: 'Bob', text: 'Bob entered'});
  history.close();

  const {entries} = (await api('history?type=system')).data;
  assert.equal(entries.length, 3);
  assert.deepEqual(entries[0].details, {reason: 'device unavailable', message: 'Bob entered'});
  assert.equal(entries[1].content, 'speechFailed');
  assert.equal(entries[1].author, 'Alice');
  assert.equal(entries[1].room, 42);
  assert.deepEqual(entries[1].details, {message, reason, reasonEn});
  assert.equal(entries[2].content, 'speechFailed');
  assert.equal(entries[2].details, undefined);
  for (const query of ['alice', message, '合成超时', 'Timed out']) {
    assert.deepEqual((await api('history?type=system&q=' + encodeURIComponent(query))).data.entries, [entries[1]]);
  }
});

test('history pagination is stable with simultaneous messages and new arrivals', async t => {
  const {path, api} = await setup(t, {});
  const history = openHistory(path);
  t.after(() => history.close());
  const config = await loadConfig(path);
  const send = () => history.message({cmd: Command.SUPER_CHAT, data: {timestamp: 10, authorName: 'Alice', content: '加油', price: 30}}, config);
  for (let i = 0; i < 52; i++) send();
  const {data: first} = await api('history?type=superChat');
  assert.equal(first.more, true);
  assert.equal(first.entries.length, 50);
  const last = first.entries.at(-1);
  send();
  const {data: next} = await api(`history?type=superChat&beforeTime=${last.time}&beforeId=${last.id}`);
  assert.equal(next.more, false);
  assert.deepEqual(next.entries.map(entry => entry.id), [2, 1]);
});

test('viewer profiles preserve public UIDs, ignore synthetic events, and cache only approved avatar images', async t => {
  const requests = [];
  const {path, api, base} = await setup(t, {events: {enter: false}, roomIds: [42]}, {
    fetchImage: async (url, options) => {
      assert.equal(options.redirect, 'error');
      requests.push(url);
      return new Response('picture', {headers: {'Content-Type': 'image/jpeg'}});
    },
  });
  const names = ['Alice', 'Bob', '1234', 'Invalid', '__proto__'];
  const profiles = async () => (await api('viewer-profiles', 'POST', {names})).data;
  assert.deepEqual(await profiles(), {});
  const config = await loadConfig(path);
  const history = openHistory(path);
  const extra = {roomId: 42, roomKey: {type: 2, value: 'private'}};
  const avatar = '//i0.hdslb.com/bfs/face/avatar.jpg';
  const enter = {cmd: Command.ENTER, data: {authorName: 'Alice', uid: '1234', avatarUrl: avatar}, extra};
  history.message(enter, config);
  assert.deepEqual((await profiles()).Alice, {avatar: 'https:' + avatar, uid: null});
  const before = (await api('history')).data;
  const profile = {cmd: Command.PROFILE, data: {authorName: 'Alice', bilibiliUid: '987654321012345678'}, extra};
  history.message({...profile, extra: {...extra, roomId: 55}}, config);
  history.message({...profile, extra: {...extra, isFromPlugin: true}}, config);
  assert.equal((await profiles()).Alice.uid, null);
  history.message(profile, config);
  assert.deepEqual((await api('history')).data, before);
  const data = [avatar, 1, 'Bob', 0, 'Hi', 0, false, 1, false, true, 0, 'id', '', 0, {}, 0, '1234'];
  for (const author of ['Bob', '1234', '__proto__']) {
    data[2] = author;
    history.message({cmd: Command.TEXT, extra: {roomId: 42, roomKey: {type: 1}}, data}, config);
  }
  history.message({cmd: Command.LIKE, data: {authorName: 'Invalid', avatarUrl: 'https://example.org/photo.jpg'}, extra}, config);
  const viewers = await profiles();
  assert.equal(viewers.Alice.uid, '987654321012345678');
  assert.equal(viewers.Bob.uid, '1234');
  assert.equal(viewers.__proto__.uid, '1234');
  assert.equal(viewers['1234'].uid, null);
  assert.equal(viewers.Invalid, undefined);
  assert.equal((await fetch(base + 'viewer-avatar?name=Invalid')).status, 404);
  assert.equal((await fetch(base + 'viewer-avatar?name=Alice&uid=987')).status, 404);
  assert.deepEqual(requests, []);
  const picture = () => fetch(base + 'viewer-avatar?name=Alice');
  assert.equal(await (await picture()).text(), 'picture');
  history.close();
  assert.equal((await picture()).headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(requests, ['https:' + avatar]);
  const next = openHistory(path);
  t.after(() => next.close());
  next.message({...enter, data: {...enter.data, avatarUrl: avatar.replace('avatar', 'new')}}, config);
  assert.equal(await (await picture()).text(), 'picture');
  assert.equal(requests[1], 'https://i0.hdslb.com/bfs/face/new.jpg');
  assert.equal((await profiles()).Alice.uid, viewers.Alice.uid);
});

test('recognizes only avatar CDN paths and gets a manually bound profile through the local host', async t => {
  for (const invalid of ['//cravatar.cn/avatar/123', '//i0.hdslb.com.evil.com/bfs/face/file.png',
    'http://127.0.0.1/file.jpg', '//i0.hdslb.com/bfs/face/../test.png', 'javascript:alert(0)']) {
    assert.equal(avatarUrl(invalid), null);
  }
  const {api} = await setup(t, {users: {Alice: {}}});
  const {data} = await api('settings');
  data.config.users.Alice.bilibiliUid = '../invalid';
  assert.equal((await api('settings', 'PUT', data)).status, 400);
  data.config.users.Alice.bilibiliUid = '12345';
  assert.equal((await api('settings', 'PUT', data)).status, 200);
  assert.equal((await api('settings')).data.config.users.Alice.bilibiliUid, '12345');
  const urls = [];
  const result = await accountAvatar('12345', async url => {
    urls.push(url);
    return urls.length === 1 ? Response.json({avatarUrl: '//i1.hdslb.com/bfs/face/face.png@100w'})
      : new Response('photo', {headers: {'Content-Type': 'image/png'}});
  }, '12450');
  assert.deepEqual(urls, ['http://127.0.0.1:12450/api/avatar_url?uid=12345', 'https://i1.hdslb.com/bfs/face/face.png']);
  assert.equal(result.image.toString(), 'photo');
});

test('service setup saves custom voices without secrets and respects disabled providers even from stale tabs', async t => {
  const {api, path} = await setup(t, {}, {
    list: listVoices,
    configured: async config => providerVoices('azure', config.customProviderVoices),
  });
  const key = 'AZURE_SPEECH_KEY';
  const original = process.env[key];
  t.after(() => {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  });
  process.env[key] = 'private-test-key';
  const {data: state} = await api('settings');
  const azure = state.providers.find(provider => provider.id === 'azure');
  assert(!azure.missing.includes(key));
  assert(!JSON.stringify(state).includes('private-test-key'));
  assert.deepEqual((await api('voices?source=azure')).data, azure.voices);
  delete process.env[key];
  const draft = toDraft(state.config);
  const voice = 'azure:zh-CN-XiaoyiNeural';
  draft.customProviderVoices = [voice];
  draft.providerVoiceNames = {[voice]: '小艺'};
  draft.providerTimeoutSeconds.azure = 45;
  draft.enabledProviders = ['azure'];
  draft.voiceCommandProviders = ['azure'];
  draft.default.voice = voice;
  draft.voiceChanges = {Alice: {voice, previous: null}};
  const saved = await api('settings', 'PUT', settingsUpdate(draft, state, false));
  assert.equal(saved.status, 200);
  assert.equal(saved.data.viewerState.Alice.voice, voice);
  const raw = await readFile(path, 'utf8');
  assert(!raw.includes(key));
  assert.deepEqual(JSON.parse(raw).customProviderVoices, [voice]);
  assert.deepEqual(saved.data.config.providerVoiceNames, {[voice]: '小艺'});
  assert.equal(saved.data.config.providerTimeoutSeconds.azure, 45);
  assert.deepEqual(JSON.parse(raw).voiceCommandProviders, ['azure']);
  const preview = {settings: toConfig(draft), text: 'test'};
  assert.match((await api('preview', 'POST', preview)).data.error, /AZURE_SPEECH_KEY/u);
  const off = toDraft(saved.data.config);
  off.enabledProviders = [];
  const disabled = await api('settings', 'PUT', settingsUpdate(off, saved.data, false));
  assert.equal(disabled.status, 200);
  assert.equal(disabled.data.config.default.voice, voice);
  assert.match((await api('preview', 'POST', preview)).data.error, /Enable and save/u);
});
