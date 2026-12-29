import assert from 'node:assert/strict';
import {test} from 'node:test';
import {messages, readLocale, setDocumentLocale} from '../ui/src/i18n.ts';
import {errorText, previewSettings, toConfig, toDraft} from '../ui/src/settings.ts';
import {validateConfig} from '../src/config.js';

test('the console defaults to English and remembers the interface language in the browser', t => {
  const document = {documentElement: {}};
  const storage = new Map();
  globalThis.window = {document, localStorage: {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value)}};
  t.after(() => { delete globalThis.window; });
  assert.equal(readLocale(), 'en');
  setDocumentLocale('zh-CN');
  assert.equal(readLocale(), 'zh-CN');
  assert.equal(document.documentElement.lang, 'zh-CN');
  assert.match(document.title, /语音播报控制台/u);
  setDocumentLocale('en');
  assert.equal(readLocale(), 'en');
  assert.equal(document.documentElement.lang, 'en');
  assert.match(document.title, /Speech console/u);

  Object.defineProperty(window, 'localStorage', {get() { throw new Error('Storage disabled'); }});
  assert.equal(readLocale(), 'en');
  setDocumentLocale('zh-CN');
  assert.equal(document.documentElement.lang, 'zh-CN');
});

test('both languages cover the same controls and preserve viewer and voice data', () => {
  assert.deepEqual(Object.keys(messages.en).sort(), Object.keys(messages['zh-CN']).sort());
  const config = validateConfig({default: {voice: '婷婷'}, users: {Alice: {spokenName: '艾莉丝'}}});
  const draft = toDraft(config);
  for (const t of Object.values(messages)) {
    assert.ok(t.currentVoice(config.default.voice, true).includes('婷婷'));
  }
  assert.deepEqual(toConfig(draft), config);
  draft.maxLength = null;
  assert.throws(() => previewSettings(draft), error => {
    assert.match(errorText(error, 'en'), /maximum number of characters/u);
    assert.match(errorText(error, 'zh-CN'), /最大播报字数/u);
    return true;
  });
});

test('Fish Audio previews use the selected model without changing the default or any viewer', () => {
  const id = '0123456789abcdef0123456789abcdef';
  const config = validateConfig({
    default: {voice: '婷婷', replacements: {'B站': '哔哩哔哩'}},
    users: {Alice: {voice: 'fish:default', playbackGain: 0.5}},
    fishAudioVoices: {[id]: 'Studio'},
  });
  const draft = toDraft(config);
  draft.default.playbackGains.fish = 1.25;
  draft.fishAudioTimeoutSeconds = 80;
  const before = structuredClone(draft);
  for (const model of [id, 'a'.repeat(32)]) {
    const preview = validateConfig(previewSettings(draft, model));
    assert.equal(preview.default.voice, `fish:${model}`);
    assert.equal(preview.default.playbackGains.fish, 1.25);
    assert.equal(preview.fishAudioTimeoutSeconds, 80);
    assert.deepEqual(preview.default.replacements, config.default.replacements);
    assert.deepEqual(preview.users, {});
  }
  assert.deepEqual(draft, before);
  assert.equal(previewSettings(draft).default.voice, '婷婷');
  assert.deepEqual(toConfig(draft).users, config.users);
  assert.equal(toConfig(draft).fishAudioTimeoutSeconds, 80);
  draft.fishAudioEnabled = false;
  assert.equal(previewSettings(draft, id).default.voice, '婷婷');
  assert.equal(previewSettings(draft).fishAudioEnabled, false);
  assert.equal(toConfig(draft).fishAudioEnabled, false);
  assert.deepEqual(toConfig(draft).users, config.users);
  draft.fishAudioTimeoutSeconds = null;
  assert.throws(() => toConfig(draft), /Fish Audio synthesis timeout/u);
});

test('preview and saved settings use independent service deadlines and one global queue limit', () => {
  const draft = toDraft(validateConfig({}));
  draft.providerTimeoutSeconds = {...draft.providerTimeoutSeconds, edge: 8, azure: 11};
  draft.maxAgeSeconds = 35;
  const preview = previewSettings(draft);
  assert.equal(preview.providerTimeoutSeconds.edge, 8);
  assert.equal(preview.providerTimeoutSeconds.azure, 11);
  assert.equal(preview.providerTimeoutSeconds.minimax, 30);
  const saved = toConfig(draft);
  assert.deepEqual(preview.providerTimeoutSeconds, saved.providerTimeoutSeconds);
  assert.equal(saved.maxAgeSeconds, 35);
  draft.providerTimeoutSeconds.azure = null;
  assert.throws(() => toConfig(draft), /azure synthesis timeout/u);
});
