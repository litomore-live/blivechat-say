import assert from 'node:assert/strict';
import test from 'node:test';
import {createDemo} from '../ui/src/demo.ts';
import {previewSettings, settingsUpdate, toDraft} from '../ui/src/settings.ts';

test('the demo has an isolated voice catalog and no fallback to a running plugin', () => {
  const demo = createDemo();
  const {providers, config} = demo('settings');
  const mimo = providers.find(item => item.id === 'mimo');
  assert.deepEqual(mimo.missing, ['MIMO_API_KEY']);
  assert(mimo.presetsOnly);
  assert(mimo.voices.some(voice => voice.name === 'mimo:冰糖'));
  assert.equal(config.providerTimeoutSeconds.mimo, 30);
  assert(providers.every(provider => provider.id === 'fish' || provider.voices.length));
  assert(demo('voices').length > 0);
  assert(demo('voices?source=edge').every(voice => voice.name.startsWith('edge:')));
  assert.equal(demo('voices?source=fish')[0].name, 'fish:default');
  assert.throws(() => demo('unknown'), /Unsupported demo operation/u);
  config.default.voice = 'changed';
  assert.notEqual(demo('settings').config.default.voice, 'changed');
});

test('demo saves keep viewer choices, audio and service changes only in this session', () => {
  const demo = createDemo();
  const initial = demo('settings');
  const draft = toDraft(structuredClone(initial.config));
  draft.voiceChanges = {Pico: {previous: demo('viewer-state').Pico.voice, voice: 'Samantha'}};
  draft.default.playbackGains.fish = 0.3;
  draft.providerTimeoutSeconds.azure = 41;
  draft.events.share = true;
  const model = 'f'.repeat(32);
  draft.fishAudioVoices[model] = 'Sample';
  const saved = demo('settings', 'PUT', settingsUpdate(draft, initial, true));
  assert.equal(saved.viewerState.Pico.voice, 'Samantha');
  assert.equal(saved.viewerState.Pico.usedToday, 1);
  assert.equal(demo('viewer-state').Pico.voice, 'Samantha');
  assert.equal(demo('fish-model?id=' + model).title, 'Sample');
  demo('fish-audio', 'PUT', {enabled: false});
  const next = demo('settings');
  assert.equal(next.config.fishAudioEnabled, false);
  assert.equal(next.config.providerTimeoutSeconds.azure, 41);
  const changed = toDraft(next.config);
  changed.default.dailyVoiceChangeLimit = 6;
  const result = demo('settings', 'PUT', settingsUpdate(changed, next, false));
  assert.equal(result.config.default.playbackGains.fish, 0.3);
  assert.equal(result.config.fishAudioVoices[model], 'Sample');
  assert.equal(result.config.events.share, true);
  assert.deepEqual(createDemo()('settings'), initial);
});

test('invalid demo edits leave the last saved settings intact', () => {
  const demo = createDemo();
  const initial = demo('settings');
  const draft = toDraft(structuredClone(initial.config));
  draft.providerTimeoutSeconds.azure = -1;
  assert.throws(() => demo('settings', 'PUT', settingsUpdate(draft, initial, false)), /Timeouts/u);
  draft.providerTimeoutSeconds.azure = 25;
  draft.users.Pico.bilibiliUid = 'invalid';
  assert.throws(() => demo('settings', 'PUT', settingsUpdate(draft, initial, false)), /UID/u);
  assert.deepEqual(demo('settings'), initial);
});

test('demo previews use local readings and length limits without contacting a provider', t => {
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network request'));
  const demo = createDemo();
  const draft = toDraft(demo('settings').config);
  draft.maxLength = 9;
  const result = demo('preview', 'POST', {settings: previewSettings(draft), text: 'TTS demo'});
  assert.equal(result.reading, 'text to s…');
  assert.equal(network.mock.callCount(), 0);
});

test('demo history filters failures, time ranges and older entries', () => {
  const now = Date.now();
  const demo = createDemo(now);
  const {entries, more} = demo('history?');
  assert(more);
  const cursor = entries.at(-1);
  const older = demo(`history?beforeTime=${cursor.time}&beforeId=${cursor.id}`);
  assert(!older.more);
  assert(older.entries.every(row => row.time < cursor.time));
  assert.equal(demo('history?type=system&q=queue').entries[0].author, '小鱼干');
  assert.equal(demo('history?type=system&q=Pico').entries.length, 1);
  assert.equal(demo('history?from=' + (now - 90000)).entries.length, 1);
  assert.equal(demo('history?until=' + (now - 3600000)).entries.length, 2);
});

test('the built demo exposes its search and sharing metadata before JavaScript runs', async () => {
  const {build} = await import('vite');
  const {output} = await build({root: 'ui', mode: 'demo', build: {write: false}, logLevel: 'error'});
  const html = output.find(file => file.fileName === 'index.html').source;
  const url = 'https://litomore-live.github.io/blivechat-say/';
  const image = output.find(file => file.fileName === 'social-preview.png');
  const png = Buffer.from(image.source);
  const app = JSON.parse(html.match(/<script type="application\/ld\+json">(.+?)<\/script>/u)[1]);
  assert.equal(app.url, url);
  assert.equal(app.image, url + image.fileName);
  assert(html.includes(`<link rel="canonical" href="${url}"`));
  assert(html.includes(`<meta name="description" content="${app.description}"`));
  assert(html.includes(`property="og:url" content="${url}"`));
  assert(html.includes(`property="og:image" content="${app.image}"`));
  assert(html.includes(`property="og:image:width" content="${png.readUInt32BE(16)}"`));
  assert(html.includes(`property="og:image:height" content="${png.readUInt32BE(20)}"`));
  assert(html.includes('name="twitter:card" content="summary_large_image"'));
  assert(html.includes(`name="twitter:image" content="${app.image}"`));
  assert.match(html, /<noscript>[\s\S]*Bilibili Live[\s\S]*弹幕[\s\S]*<\/noscript>/u);
});
