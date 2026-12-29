import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setImmediate as nextTurn, setTimeout as delay} from 'node:timers/promises';
import test from 'node:test';
import {configPath, initializeConfig, loadConfig, speechOptions, validateConfig, validateVoices} from '../src/config.js';
import {watchConfig} from '../src/watch-config.js';
import {openVoiceState} from '../src/voice-state.js';
import {SpeechQueue} from '../src/queue.js';
import {createVoiceCatalog} from '../src/voice-selection.js';
import {fishVoice} from '../src/fish-audio.js';
import {cloudSources, providerVoices} from '../src/providers.js';
import {resolveVoice} from '../src/voice-service.js';

const installedVoices = async () => [{name: 'Tingting'}, {name: 'Meijia'},
  {name: 'Siri Voice 2 (zh-CN)', identifier: 'siri-id', aliases: ['Siri']}];
const input = (voice = 'Tingting', userVoice = 'Meijia') => ({default: {voice}, users: {'小明': {voice: userVoice}}});

test('reads legacy templates only as event switches and honors explicit event settings', () => {
  const config = validateConfig({
    templates: {like: '', paidGift: '谢谢{author}', follow: '', text: '旧文案'},
    events: {follow: true},
  });
  assert.deepEqual(config.events, {text: true, enter: true, like: false, follow: true, share: false, superChat: true,
    paidGift: true, freeGift: false, member: false});
  assert.equal('templates' in config, false);
  assert.throws(() => validateConfig({events: {unknown: false}}));
});

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'blivechat-say-config-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  return join(directory, 'config.json');
}
async function until(predicate) {
  const deadline = Date.now() + 4000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, 'timed out waiting for config reload');
    await delay(10);
  }
}

test('resolves the shared config location and ignores relative XDG paths', () => {
  assert.equal(configPath({}, '/home/test'), '/home/test/.config/blivechat-say/config.json');
  assert.equal(configPath({XDG_CONFIG_HOME: '/custom'}, '/home/test'), '/custom/blivechat-say/config.json');
  assert.equal(configPath({XDG_CONFIG_HOME: 'relative'}, '/home/test'), '/home/test/.config/blivechat-say/config.json');
});

test('migrates both old files once, preserves precedence and never overwrites the destination', async t => {
  const path = await fixture(t);
  const legacyDirectory = join(path, '..', 'legacy');
  await mkdir(legacyDirectory);
  const original = '{"voice":"Meijia","rate":180,"templates":{"paidGift":"谢谢{author}"},"followWebFallback":false}';
  await writeFile(join(legacyDirectory, 'config.json'), original);
  await writeFile(join(legacyDirectory, 'user-voices.json'), '{"#default":"Tingting","小明":"Meijia","__proto__":"Siri"}');
  await initializeConfig({path, legacyDirectory});
  const config = await loadConfig(path);
  assert.equal(config.default.voice, 'Tingting');
  assert.equal(config.default.rate, 180);
  assert.equal(config.events.paidGift, true);
  assert.equal('templates' in config, false);
  assert.equal(config.events.enter, true);
  assert.equal(config.events.like, true);
  assert.equal(config.followWebFallback, false);
  assert.equal(config.users['小明'].voice, 'Meijia');
  assert.equal(config.users.__proto__.voice, 'Siri');
  assert.equal(await readFile(join(legacyDirectory, 'config.json'), 'utf8'), original);
  await writeFile(path, '{}');
  await writeFile(join(legacyDirectory, 'config.json'), 'invalid');
  await initializeConfig({path, legacyDirectory});
  assert.equal(await readFile(path, 'utf8'), '{}');
});

test('initializes absent directories and rejects invalid legacy configs before creating a config', async t => {
  const root = await fixture(t);
  const path = join(root, 'nested/config.json');
  await initializeConfig({path, legacyDirectory: join(root, 'missing')});
  assert.equal((await loadConfig(path)).default.voice, '');
  const legacyDirectory = join(root, 'legacy');
  await mkdir(legacyDirectory);
  for (const invalid of ['null', '[]', '{"voice":42}', '{"unknown":true}']) {
    await rm(path);
    await writeFile(join(legacyDirectory, 'config.json'), invalid);
    await assert.rejects(initializeConfig({path, legacyDirectory}));
    await assert.rejects(readFile(path), {code: 'ENOENT'});
    await writeFile(path, '{}');
  }
});

test('validates nested fields and installed names, identifiers and aliases', async () => {
  for (const key of ['ignoredUsers', 'ignoredEnterUsers']) {
    for (const invalid of ['小明', null, ['小明', 42], ['  ']]) {
      assert.throws(() => validateConfig({[key]: invalid}), new RegExp(key, 'u'));
    }
  }
  for (const invalid of [[], null, 42, {voice: 'Tingting'}, {default: []}, {default: {typo: 1}},
    {users: []}, {users: {'小明': 'Meijia'}}, {users: {'小明': {voice: ''}}},
    {users: {' ': {voice: 'Tingting'}}}, {users: {'小明': {voice: 'Tingting', rate: 10}}}]) {
    assert.throws(() => validateConfig(invalid));
  }
  const catalog = createVoiceCatalog(await installedVoices());
  for (const voice of ['Tingting', 'siri-id', 'Siri']) validateVoices(validateConfig(input(voice)), catalog);
  assert.throws(() => validateVoices(validateConfig(input('Missing')), catalog), /默认音色「Missing」不可用/u);
  assert.throws(() => validateVoices(validateConfig(input('Tingting', 'Missing')), catalog), /用户「小明」/u);
  validateVoices(validateConfig({}), catalog);
  const config = validateConfig(JSON.parse('{"default":{"voice":"Tingting","rate":180},"users":{"default":{"voice":"Meijia"},"#default":{"voice":"Siri"},"__proto__":{"voice":"Siri"}}}'));
  for (const author of ['#default', '__proto__']) assert.equal(speechOptions(config, {platform: 'darwin', author}).voice, 'Siri');
  assert.equal(speechOptions(config, {platform: 'darwin', author: 'default'}).voice, 'Meijia');
  for (const author of [undefined, 'toString', '未配置']) {
    assert.deepEqual(speechOptions(config, {platform: 'darwin', author}), {skipRunningCheck: true, voice: 'Tingting', rate: 180});
  }
});

test('accepts only finite playback multipliers from 0 to 2 for viewers and sources', () => {
  for (const gain of [-0.1, 2.01, '1', null, false, NaN, Infinity]) {
    assert.throws(() => validateConfig({users: {Alice: {playbackGain: gain}}}), /Alice.*playbackGain/u);
    assert.throws(() => validateConfig({default: {playbackGains: {fish: gain}}}), /playbackGains\.fish/u);
  }
});

test('validates global and viewer readings and lets a viewer inherit the default voice', () => {
  for (const replacements of [null, [], 'text', {'': 'empty'}, {word: 3}]) {
    assert.throws(() => validateConfig({default: {replacements}}), /default\.replacements/u);
    assert.throws(() => validateConfig({users: {Alice: {replacements}}}), /replacements/u);
  }
  for (const spokenName of ['', '   ', null, 10]) {
    assert.throws(() => validateConfig({users: {Alice: {spokenName}}}), /spokenName/u);
  }
  for (const chatBodyOnly of ['false', 1, null]) {
    assert.throws(() => validateConfig({users: {Alice: {chatBodyOnly}}}), /chatBodyOnly/u);
  }
  const config = validateConfig({default: {voice: 'Meijia'}, users: {Alice: {replacements: {}}, Bob: {spokenName: '小明'}}});
  for (const author of ['Alice', 'Bob']) assert.equal(speechOptions(config, {author}).voice, 'Meijia');
});

test('reloads atomic saves, caches speech lookups and retains the last valid whole config on errors/deletion', {timeout: 10000}, async t => {
  const path = await fixture(t);
  await writeFile(path, JSON.stringify(input()));
  const errors = [];
  let enumerations = 0;
  const settings = await watchConfig({path, intervalMs: 20, log: () => {}, onError: error => errors.push(error),
    getVoices: async () => { enumerations++; return installedVoices(); }});
  t.after(() => settings.close());
  const before = enumerations;
  for (let i = 0; i < 1000; i++) assert.equal(speechOptions(settings.config, {platform: 'darwin', author: '小明'}).voice, 'Meijia');
  assert.equal(enumerations, before);
  await writeFile(`${path}.tmp`, JSON.stringify({...input('Siri', 'Tingting'), events: {enter: false}}));
  await rename(`${path}.tmp`, path);
  await until(() => settings.config.default.voice === 'Siri');
  const good = settings.config;
  for (const invalid of ['{"default":', JSON.stringify(input('Missing')), '{"events":{"enter":"false"}}']) {
    const count = errors.length;
    await writeFile(path, invalid);
    await until(() => errors.length > count);
    assert.equal(settings.config, good);
  }
  const count = errors.length;
  await rm(path);
  await until(() => errors.length > count);
  assert.equal(settings.config, good);
  await writeFile(path, '{}');
  await until(() => settings.config.default.voice === '');
  assert.equal(settings.config.users['小明'].voice, 'Tingting');
});

test('fails initial invalid configs and closes its watcher', async t => {
  const path = await fixture(t);
  await writeFile(path, 'invalid');
  await assert.rejects(watchConfig({path, getVoices: installedVoices}));
  await writeFile(path, JSON.stringify(input('Missing')));
  await assert.rejects(watchConfig({path, getVoices: installedVoices}), /不可用/u);
});

test('voice changes persist separately, preserve JSON edits and count successful changes by local day', async t => {
  const path = await fixture(t);
  const viewer = {spokenName: '小明', replacements: {GG: '好耶'}};
  const original = {templates: {like: ''}, default: {dailyVoiceChangeLimit: 2}, users: {Alice: viewer}};
  await writeFile(path, JSON.stringify(original));
  let date = new Date(2026, 11, 5, 23, 59);
  const open = () => watchConfig({path, now: () => date, getVoices: installedVoices, log() {}, intervalMs: 60_000});
  let settings = await open();
  t.after(() => settings.close());
  // Include an editor save that the poller has not seen yet.
  original.maxLength = 84;
  await writeFile(path, JSON.stringify(original));
  await Promise.all([settings.setUserVoice('Alice', 'siri-id'), settings.setUserVoice('__proto__', 'Meijia')]);
  await assert.rejects(settings.setUserVoice('Alice', 'Siri'), /已在使用/u);
  await assert.rejects(settings.setUserVoice('Alice', 'missing'), /不可用/u);
  const disk = JSON.parse(await readFile(path, 'utf8'));
  assert.deepEqual(disk, original);
  assert.equal(settings.config.users.__proto__.voice, 'Meijia');
  assert.deepEqual(settings.config.users.Alice, {...viewer, voice: 'siri-id',
    voiceChangeUsage: {date: '2026-12-05', count: 1, limit: 2, inherited: true}});
  settings.close();
  settings = await open();
  const changes = await Promise.allSettled(['Tingting', 'Meijia'].map(voice => settings.setUserVoice('Alice', voice)));
  assert.equal(changes[0].status, 'fulfilled');
  assert.match(changes[1].reason.message, /上限/u);
  assert.equal(settings.config.users.Alice.voice, 'Tingting');
  date = new Date(2026, 11, 6, 0, 0);
  await settings.setUserVoice('Alice', 'Meijia');
  assert.deepEqual(settings.config.users.Alice.voiceChangeUsage, {date: '2026-12-06', count: 1, limit: 2, inherited: true});
});

test('Fish Audio synthesis timeout defaults independently of the queue and fits a Node timer', () => {
  assert.equal(validateConfig({maxAgeSeconds: 10}).fishAudioTimeoutSeconds, 60);
  assert.equal(validateConfig({fishAudioTimeoutSeconds: 1}).maxAgeSeconds, 30);
  for (const fishAudioTimeoutSeconds of [null, 0, -1, 1.5, '60', 2_147_484]) {
    assert.throws(() => validateConfig({fishAudioTimeoutSeconds}), /fishAudioTimeoutSeconds|Fish Audio/u);
  }
});

test('Fish Audio chat voice changes require opt-in for viewers and the broadcaster', async t => {
  const path = await fixture(t);
  const custom = 'fish:0123456789abcdef0123456789abcdef';
  const original = {ownerRoomId: 123, users: {Pinned: {voice: custom}}};
  await writeFile(path, JSON.stringify(original));
  const getVoices = async () => [...await installedVoices(), fishVoice('fish:default'), fishVoice(custom)];
  const settings = await watchConfig({path, getVoices, log() {}, intervalMs: 60_000});
  t.after(() => settings.close());
  assert.equal(settings.config.allowFishAudioVoiceCommands, false);
  assert.throws(() => validateConfig({allowFishAudioVoiceCommands: 'false'}), /必须是布尔值/u);
  await assert.rejects(settings.setUserVoice('Alice', 'fish:default'), /已关闭/u);
  await assert.rejects(settings.setUserVoice('Bob', custom, original.ownerRoomId), /已关闭/u);
  assert.equal(settings.config.users.Alice, undefined);
  assert.equal(settings.config.users.Bob, undefined);
  assert.equal(settings.config.users.Pinned.voice, custom);

  await settings.setUserVoice('Alice', 'Tingting');
  await writeFile(path, JSON.stringify({...original, allowFishAudioVoiceCommands: true}));
  await settings.setUserVoice('Alice', 'fish:default');
  await settings.setUserVoice('Bob', custom, original.ownerRoomId);
  assert.equal(settings.config.users.Alice.voice, 'fish:default');
  assert.equal(settings.config.users.Bob.voice, custom);

  await writeFile(path, JSON.stringify({...original, allowFishAudioVoiceCommands: false}));
  await assert.rejects(settings.setUserVoice('Alice', custom), /已关闭/u);
  assert.equal(settings.config.users.Alice.voice, 'fish:default');
  assert.equal(settings.config.users.Alice.voiceChangeUsage.count, 2);
});

test('each cloud service requires separate /voice permission for viewers and the broadcaster', async t => {
  assert.deepEqual(validateConfig({}).voiceCommandProviders, ['native', 'edge']);
  for (const voiceCommandProviders of [true, null, 'azure', ['fish'], ['unknown'], ['azure', 'azure']]) {
    assert.throws(() => validateConfig({voiceCommandProviders}), /voiceCommandProviders/u);
  }
  const path = await fixture(t);
  const custom = 'azure:zh-CN-XiaoyiNeural';
  const rules = {ownerRoomId: 123, enabledProviders: cloudSources, customProviderVoices: [custom]};
  const save = changes => writeFile(path, JSON.stringify({...rules, ...changes}));
  await save({});
  const getVoices = async config => cloudSources.flatMap(id => providerVoices(id, config.customProviderVoices));
  const settings = await watchConfig({path, getVoices, log() {}, intervalMs: 60_000});
  t.after(() => settings.close());
  for (const id of cloudSources) {
    const voice = providerVoices(id).at(-1).name;
    await assert.rejects(settings.setUserVoice(id, voice), /已关闭通过 \/voice/u);
    await assert.rejects(settings.setUserVoice(id, voice, 123), /已关闭通过 \/voice/u);
    await save({voiceCommandProviders: [id]});
    await settings.setUserVoice(id, resolveVoice(voice, settings.catalog));
    await settings.setUserVoice(id, providerVoices(id)[0].name, 123);
    assert.equal(settings.config.users[id].voiceChangeUsage.count, 1);
  }
  await save({voiceCommandProviders: ['azure']});
  await assert.rejects(settings.setUserVoice('azure', 'azure:zh-CN-MissingNeural'), /不可用/u);
  await settings.setUserVoice('azure', custom);
  await save({voiceCommandProviders: ['azure'], enabledProviders: []});
  await assert.rejects(settings.setUserVoice('azure', providerVoices('azure')[0].name, 123), /Azure Speech 已关闭/u);
  assert.equal(settings.config.users.azure.voice, custom);
  assert.equal(settings.config.users.azure.voiceChangeUsage.count, 2);
});

test('system voices and Edge can be restricted before any on-demand Edge lookup', async t => {
  const path = await fixture(t);
  await writeFile(path, JSON.stringify({voiceCommandProviders: []}));
  let lookups = 0;
  const getVoices = async () => { lookups++; return installedVoices(); };
  const settings = await watchConfig({path, getVoices, log() {}, intervalMs: 60_000});
  t.after(() => settings.close());
  await assert.rejects(settings.setUserVoice('Alice', 'Tingting'), /已关闭通过 \/voice/u);
  await assert.rejects(settings.setUserVoice('Alice', resolveVoice('晓晓', settings.catalog)), /Microsoft Edge/u);
  assert.equal(lookups, 1);
  assert.equal(settings.config.users.Alice, undefined);
});

test('editing an effective voice limit resets usage even if the limit is changed back before the next command', async t => {
  const path = await fixture(t);
  await writeFile(path, JSON.stringify({users: {Bob: {dailyVoiceChangeLimit: 1}}}));
  const settings = await watchConfig({path, getVoices: installedVoices, intervalMs: 10, log() {}});
  t.after(() => settings.close());
  await settings.setUserVoice('Alice', 'Meijia');
  await settings.setUserVoice('Bob', 'Siri');
  await assert.rejects(settings.setUserVoice('Bob', 'Meijia'), /上限/u);
  async function edit(change) {
    const input = JSON.parse(await readFile(path, 'utf8'));
    change(input);
    await writeFile(path + '.edit', JSON.stringify(input));
    await rename(path + '.edit', path);
  }
  await edit(input => { input.users.Alice = {dailyVoiceChangeLimit: 3}; });
  await until(() => settings.config.users.Alice.voiceChangeUsage.count === 0);
  await settings.setUserVoice('Alice', 'Siri');
  await edit(input => {
    delete input.users.Alice;
    input.default = {dailyVoiceChangeLimit: 0};
  });
  await until(() => settings.config.default.dailyVoiceChangeLimit === 0);
  assert.equal(settings.config.users.Alice.voiceChangeUsage.count, 0);
  assert.equal(settings.config.users.Bob.voiceChangeUsage.count, 1);
  await assert.rejects(settings.setUserVoice('Alice', 'Tingting'), /上限/u);
  await edit(input => { input.users.Bob.dailyVoiceChangeLimit = 2; });
  await until(() => settings.config.users.Bob.voiceChangeUsage.count === 0);
  await edit(input => { input.users.Bob.dailyVoiceChangeLimit = 1; });
  await settings.setUserVoice('Bob', 'Meijia');
  assert.equal(settings.config.users.Bob.voiceChangeUsage.count, 1);
  await edit(input => { delete input.users.Bob; });
  await until(() => settings.config.users.Bob.voiceChangeUsage.limit === 0);
  assert.equal(settings.config.users.Bob.voiceChangeUsage.count, 0);
  assert.deepEqual((await loadConfig(path)).users, {});
});

test('validates default and viewer limits and leaves newer edits intact during Edge voice discovery', async t => {
  assert.equal(validateConfig({}).default.dailyVoiceChangeLimit, 3);
  for (const limit of [-1, 1.5, '2', null]) {
    assert.throws(() => validateConfig({default: {dailyVoiceChangeLimit: limit}}), /dailyVoiceChangeLimit/u);
    assert.throws(() => validateConfig({users: {Alice: {dailyVoiceChangeLimit: limit}}}), /dailyVoiceChangeLimit/u);
  }
  const path = await fixture(t);
  await writeFile(path, '{}');
  const edge = 'edge:zh-CN-XiaoxiaoNeural';
  const listing = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const settings = await watchConfig({path, intervalMs: 60_000, log() {}, getVoices: async config => {
    if (!config.users.Alice?.voice) return [];
    listing.resolve();
    await resume.promise;
    return [{name: edge, displayName: '晓晓', engine: 'edge'}];
  }});
  t.after(() => settings.close());
  const updating = settings.setUserVoice('Alice', edge);
  await listing.promise;
  await writeFile(path, '{"maxLength":42}');
  resume.resolve();
  await assert.rejects(updating, /配置已变更/u);
  assert.equal(await readFile(path, 'utf8'), '{"maxLength":42}');
  assert.equal(await settings.setUserVoice('Alice', edge), '晓晓');
  assert.equal(settings.config.users.Alice.voiceChangeUsage.count, 1);
});

test('queued authors use the latest default and user voices while current speech continues', async t => {
  const path = await fixture(t);
  await writeFile(path, JSON.stringify(input()));
  const settings = await watchConfig({path, getVoices: installedVoices, intervalMs: 20, log: () => {}});
  t.after(() => settings.close());
  const spoken = [];
  let release;
  const queue = new SpeechQueue({maxQueueSize: 5, maxAgeSeconds: 30, cancel: async () => {},
    speak: async ({text, author}) => {
      spoken.push({text, voice: speechOptions(settings.config, {platform: 'darwin', author}).voice});
      if (text === 'first') await new Promise(resolve => { release = resolve; });
    }});
  t.after(() => queue.stop());
  queue.enqueue({text: 'first', author: '小明'});
  queue.enqueue({text: 'second', author: '小明'});
  queue.enqueue({text: 'third', author: '其他用户'});
  await writeFile(path, JSON.stringify(input('Meijia', 'Siri')));
  await until(() => settings.config.default.voice === 'Meijia');
  assert.deepEqual(spoken, [{text: 'first', voice: 'Meijia'}]);
  release();
  await nextTurn();
  assert.deepEqual(spoken, [{text: 'first', voice: 'Meijia'}, {text: 'second', voice: 'Siri'}, {text: 'third', voice: 'Meijia'}]);
});

test('closing the watcher prevents an in-flight reload from applying', async t => {
  const path = await fixture(t);
  await writeFile(path, '{}');
  let release;
  let enumerations = 0;
  const settings = await watchConfig({path, intervalMs: 20, log: () => {}, getVoices: async () => {
    enumerations++;
    if (enumerations > 1) await new Promise(resolve => { release = resolve; });
    return installedVoices();
  }});
  t.after(() => settings.close());
  assert.equal(enumerations, 1, 'enumerates voices on startup even with no configured voice');
  await writeFile(path, JSON.stringify(input()));
  await until(() => release);
  settings.close();
  release();
  await nextTurn();
  assert.equal(settings.config.default.voice, '');
});

test('imports only tracked voices, preserves the original backup and retries without overwriting live choices', async t => {
  const path = await fixture(t);
  const usage = {date: '2026-12-05', count: 2, limit: 3, inherited: true};
  const raw = JSON.stringify({users: {Alice: {voice: 'Meijia', spokenName: '小明', voiceChangeUsage: usage},
    Bob: {voice: 'Siri'}, ['__proto__']: {voice: 'Siri', voiceChangeUsage: usage}}});
  await writeFile(path, raw);
  const state = openVoiceState(path);
  t.after(() => state.close());
  const first = state.migrate();
  assert.equal(first.migrated, 2);
  assert.equal(await readFile(first.backup, 'utf8'), raw);
  assert.deepEqual(JSON.parse(await readFile(path)), {users: {Alice: {spokenName: '小明'}, Bob: {voice: 'Siri'}}});
  const rules = await loadConfig(path);
  assert.deepEqual(state.effectiveConfig(rules).users.Alice, {spokenName: '小明', voice: 'Meijia', voiceChangeUsage: usage});
  state.changeVoice('Alice', 'Tingting', {rules, date: usage.date, catalog: createVoiceCatalog(await installedVoices())});
  await writeFile(path, raw);
  state.migrate();
  assert.equal(state.effectiveConfig(rules).users.Alice.voice, 'Tingting');
  assert.equal(state.effectiveConfig(rules).users.Alice.voiceChangeUsage.count, 3);
  assert.equal(state.migrate().migrated, 0);
});

test('migrates legacy audio settings after backing up JSON and preserves newer SQLite edits on retry', async t => {
  const path = await fixture(t);
  const id = '0123456789abcdef0123456789abcdef';
  const original = {default: {voice: 'Tingting', playbackGains: {fish: 1.6}}, fishAudioVoices: {[id]: 'Studio'}};
  await writeFile(path, JSON.stringify(original));
  const state = openVoiceState(path);
  t.after(() => state.close());

  state.migrateAudioSettings({keepConfig: true});
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), original);
  const rules = await loadConfig(path);
  const audio = state.audioSettings(rules);
  assert.deepEqual(audio.fishAudioVoices, {[id]: 'Studio'});
  assert.deepEqual(audio.playbackGains, {native: 1, edge: 1, fish: 1.6});
  const saved = state.saveAudioSettings(rules, {fishAudioVoices: {}, playbackGains: {native: 0.7, edge: 1, fish: 0.8}}, audio.revision);

  const backup = state.migrateAudioSettings();
  assert.deepEqual(JSON.parse(await readFile(backup, 'utf8')), original);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), {default: {voice: 'Tingting'}});
  assert.deepEqual(state.audioSettings(await loadConfig(path)), saved);
  assert.equal(state.migrateAudioSettings(), undefined);
});

test('independent connections share the quota and owner changes preserve the remaining allowance', async t => {
  const path = await fixture(t);
  const raw = JSON.stringify({ownerRoomId: 123, default: {dailyVoiceChangeLimit: 1}});
  await writeFile(path, raw);
  const open = () => watchConfig({path, getVoices: installedVoices, log() {}, intervalMs: 15});
  const first = await open();
  const second = await open();
  t.after(() => { first.close(); second.close(); });
  const results = await Promise.allSettled([first.setUserVoice('Alice', 'Meijia'), second.setUserVoice('Alice', 'Tingting')]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.match(results.find(result => result.status === 'rejected').reason.message, /上限/u);
  await assert.rejects(first.setUserVoice('Alice', 'Siri', 456), /房间/u);
  await first.setUserVoice('Alice', 'Siri', 123);
  await until(() => second.config.users.Alice?.voice === 'Siri' && second.config.users.Alice.voiceChangeUsage?.count === 1);
  await assert.rejects(second.setUserVoice('Alice', 'Meijia'), /上限/u);
  await first.setUserVoice('New viewer', 'Siri', 123);
  assert.equal(first.config.users['New viewer'].voiceChangeUsage.count, 0);
  await second.setUserVoice('New viewer', 'Meijia');
  assert.equal(await readFile(path, 'utf8'), raw);
});

test('config locks sync validated voices, preserve usage and release on removal of just the voice field', async t => {
  const path = await fixture(t);
  const date = new Date(2026, 11, 5, 12);
  const rules = {ownerRoomId: 123, users: {Alice: {spokenName: '小明', replacements: {GG: '好耶'}}}};
  const save = () => writeFile(path, JSON.stringify(rules));
  await save();
  const settings = await watchConfig({path, getVoices: installedVoices, log() {}, now: () => date});
  t.after(() => settings.close());
  const state = openVoiceState(path);
  t.after(() => state.close());
  const stored = () => state.effectiveConfig(validateConfig({})).users;
  await settings.setUserVoice('Alice', 'Tingting');
  const usage = stored().Alice.voiceChangeUsage;
  rules.users.Alice.voice = 'Meijia';
  rules.users.Bob = {voice: 'Siri'};
  await save();
  await assert.rejects(settings.setUserVoice('Alice', 'Siri'), /配置锁定/u);
  await assert.rejects(settings.setUserVoice('Alice', 'Tingting', 123), /配置锁定/u);
  assert.equal(settings.config.users.Alice.voice, 'Meijia');
  assert.equal(stored().Alice.voice, 'Meijia');
  assert.deepEqual(stored().Alice.voiceChangeUsage, usage);
  assert.equal(stored().Bob.voiceChangeUsage.count, 0);
  rules.users.Alice.voice = 'Siri';
  rules.users.Bob.voice = 'missing';
  await save();
  await assert.rejects(settings.setUserVoice('Alice', 'Tingting'), /不可用/u);
  assert.equal(stored().Alice.voice, 'Meijia');
  rules.users.Bob = {};
  await save();
  await assert.rejects(settings.setUserVoice('Alice', 'Tingting'), /配置锁定/u);
  assert.equal(stored().Alice.voice, 'Siri');
  delete rules.users.Alice.voice;
  await save();
  await assert.rejects(settings.setUserVoice('Alice', 'siri-id'), /已在使用/u);
  assert.equal(stored().Alice.voice, 'Siri');
  await settings.setUserVoice('Alice', 'Tingting');
  await settings.setUserVoice('Bob', 'Meijia');
  assert.equal(stored().Alice.voiceChangeUsage.count, usage.count + 1);
  assert.deepEqual(settings.config.users.Alice.replacements, {GG: '好耶'});
  assert.equal(settings.config.users.Alice.spokenName, '小明');
  assert.deepEqual(JSON.parse(await readFile(path)), rules);
});

test('one-time initial voice import unlocks old preferences and keeps newer SQLite choices', async t => {
  const path = await fixture(t);
  await writeFile(path, '{}');
  const settings = await watchConfig({path, getVoices: installedVoices, log() {}});
  await settings.setUserVoice('Alice', 'Tingting');
  const usage = settings.config.users.Alice.voiceChangeUsage;
  settings.close();
  const rules = {users: {Alice: {voice: 'Siri'}, Bob: {voice: 'Meijia', spokenName: '小明'}}};
  const raw = JSON.stringify(rules);
  await writeFile(path, raw);
  const state = openVoiceState(path);
  t.after(() => state.close());
  const result = state.migrate({importInitialVoices: true});
  assert.equal(result.migrated, 2);
  assert.equal(await readFile(result.backup, 'utf8'), raw);
  assert.deepEqual(JSON.parse(await readFile(path)), {users: {Bob: {spokenName: '小明'}}});
  const {users} = state.effectiveConfig(await loadConfig(path));
  assert.deepEqual(users.Alice, {voice: 'Tingting', voiceChangeUsage: usage});
  assert.equal(users.Bob.voice, 'Meijia');
  assert.equal(users.Bob.voiceChangeUsage.count, 0);
  assert.equal(state.migrate({importInitialVoices: true}).migrated, 0);
});
