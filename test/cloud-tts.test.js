import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {synthesizeCloud} from '../src/cloud-tts.js';
import {validateConfig, validateVoices} from '../src/config.js';
import {cloudSources, providerInfo, providers, providerVoices, validCloudVoice} from '../src/providers.js';
import {SpeechQueue} from '../src/queue.js';
import {planAnnouncement, previewSpeech} from '../src/speech.js';
import {createVoiceCatalog} from '../src/voice-selection.js';

const text = '欢迎 <问好> & 666';
const mp3 = Buffer.from('test audio');
const b64 = mp3.toString('base64');
const signal = new AbortController().signal;
const env = Object.fromEntries(Object.values(providers).flatMap(item => item.env.map(key => [key, 'test'])));
env.AZURE_SPEECH_REGION = 'eastasia';
const voiceFor = id => providerVoices(id)[0];

test('service deadlines merge independently and reject invalid timers and providers', () => {
  const config = validateConfig({providerTimeoutSeconds: {edge: 5, azure: 90}});
  assert.equal(config.providerTimeoutSeconds.edge, 5);
  assert.equal(config.providerTimeoutSeconds.azure, 90);
  assert.equal(config.fishAudioTimeoutSeconds, 60);
  for (const id of ['edge', ...cloudSources]) {
    assert.equal(validateConfig({}).providerTimeoutSeconds[id], 30);
  }
  for (const providerTimeoutSeconds of [null, [], {native: 1}, {fish: 12}, {bad: 10}, {edge: null},
    {azure: 2_147_484}, {volc: '30'}, {minimax: 0}, {google: -1}, {xfyun: 1.5}]) {
    assert.throws(() => validateConfig({providerTimeoutSeconds}));
  }
});

test('custom voice names follow IDs and cannot refer to unrelated or removed voices', () => {
  const voice = 'azure:zh-CN-XiaoyiNeural';
  const customProviderVoices = [voice];
  const providerVoiceNames = {[voice]: '小艺'};
  const config = validateConfig({customProviderVoices, providerVoiceNames});
  const result = providerVoices('azure', config.customProviderVoices, config.providerVoiceNames);
  assert.equal(result.find(item => item.name === voice).displayName, 'Azure Speech · 小艺');
  assert.throws(() => validateConfig({providerVoiceNames}));
  assert.throws(() => validateConfig({customProviderVoices, providerVoiceNames: {[voice]: 42}}));
});

test('preview and live synthesis apply the chosen service deadline and report it on timeout', async t => {
  const previous = process.env.GOOGLE_TTS_API_KEY;
  process.env.GOOGLE_TTS_API_KEY = 'test';
  t.after(() => {
    if (previous === undefined) delete process.env.GOOGLE_TTS_API_KEY;
    else process.env.GOOGLE_TTS_API_KEY = previous;
  });
  let deadline;
  const timers = t.mock.method(AbortSignal, 'timeout', () => {
    deadline = new AbortController();
    return deadline.signal;
  });
  function stall(signal) {
    deadline.abort(new DOMException('deadline', 'TimeoutError'));
    signal.throwIfAborted();
  }
  t.mock.method(globalThis, 'fetch', async (url, {signal}) => stall(signal));
  for (const [voice, expected] of [[voiceFor('google').name, /Google Cloud 合成超时（12 秒）/u], ['edge:en', /Edge 合成超时（7 秒）/u]]) {
    const config = validateConfig({enabledProviders: ['google'], default: {voice}, providerTimeoutSeconds: {edge: 7, google: 12}});
    const context = {config, platform: 'darwin', runEdge: async (command, args, {signal}) => stall(signal)};
    await assert.rejects(previewSpeech(text, {...context, useExactVoice: true}), expected);
    await assert.rejects(planAnnouncement({text}, context).prepare(signal), expected);
  }
  assert.deepEqual(timers.mock.calls.map(call => call.arguments[0]), [12000, 12000, 7000, 7000]);
});

test('all cloud presets are isolated from system voice matching and disabled by default', () => {
  const catalog = createVoiceCatalog(cloudSources.flatMap(id => providerVoices(id)));
  assert.deepEqual(validateConfig({}).enabledProviders, []);
  assert.equal(catalog.match('zh-CN'), undefined);
  for (const id of cloudSources) {
    for (const {name} of providerVoices(id)) {
      assert(validCloudVoice(name));
      assert.equal(catalog.select(name, 'en-US'), name);
      validateVoices(validateConfig({default: {voice: name}}), catalog);
    }
  }
  assert.throws(() => validateConfig({enabledProviders: ['fish']}));
  assert.throws(() => validateConfig({customProviderVoices: ['elevenlabs:../../other']}));
  assert.throws(() => validateConfig({customProviderVoices: ['azure:zh-CN-Voice" />']}));
});

for (const id of cloudSources.filter(key => key !== 'xfyun')) {
  test(id + ' sends text and the selected voice and decodes MP3', async () => {
    const voice = voiceFor(id).name;
    const key = voice.slice(id.length + 1);
    const request = async (url, {body, headers, method, redirect}) => {
      assert.equal(method, 'POST');
      assert.equal(redirect, 'error');
      assert(url.startsWith('https://'));
      const data = id === 'azure' ? null : JSON.parse(body);
      const audio = () => new Response(mp3, {headers: {'content-type': 'audio/mpeg'}});
      switch (id) {
        case 'azure':
          assert(url.startsWith('https://eastasia.tts.speech.microsoft.com/'));
          assert(body.includes('欢迎 &lt;问好&gt; &amp; 666'));
          assert(body.includes(key));
          return audio();
        case 'google':
          assert.equal(data.input.text, text);
          assert.deepEqual(data.voice, {name: key, languageCode: 'cmn-CN'});
          return Response.json({audioContent: b64});
        case 'volc':
          assert.equal(headers['X-Api-Resource-Id'], 'seed-tts-2.0');
          assert.equal(data.req_params.text, text);
          assert.equal(data.req_params.speaker, key);
          return new Response('event: 352\r\ndata: {"code":0,"data":"' + b64 + '"}\r\n\r\nevent: 152\ndata: {"code":20000000}\n');
        case 'minimax':
          assert.equal(data.voice_setting.voice_id, key);
          assert.equal(data.text, text);
          return Response.json({base_resp: {status_code: 0}, data: {audio: mp3.toString('hex')}});
        case 'mimo':
          assert.equal(url, 'https://api.xiaomimimo.com/v1/chat/completions');
          assert.equal(headers['api-key'], 'test');
          assert.equal(data.model, 'mimo-v2.5-tts');
          assert.equal(data.stream, false);
          assert.deepEqual(data.messages, [{role: 'assistant', content: text}]);
          assert.deepEqual(data.audio, {voice: key, format: 'mp3'});
          return Response.json({choices: [{message: {audio: {data: b64}}}]});
        case 'elevenlabs':
          assert(url.endsWith('/' + key));
          assert.equal(data.text, text);
          assert.equal(data.model_id, 'eleven_flash_v2_5');
          return audio();
        case 'aliyun':
          assert.equal(data.voice, key);
          assert.equal(data.text, text);
          assert.equal(data.token, 'test');
          return audio();
        case 'tencent':
          assert.match(headers.Authorization, /^TC3-HMAC-SHA256 Credential=test\/.+\/tts\/tc3_request, SignedHeaders=content-type;host, Signature=[0-9a-f]{64}$/u);
          assert.equal(data.VoiceType, Number(key));
          assert.equal(data.Text, text);
          return Response.json({Response: {Audio: b64}});
      }
    };
    assert.deepEqual(await synthesizeCloud(text, {voice}, signal, {env, request}), mp3);
  });
}

test('MiMo accepts Chinese presets, rejects unsupported IDs and keeps credentials private', async () => {
  const voice = 'mimo:冰糖';
  const info = providerInfo({MIMO_API_KEY: 'sample-secret'}).find(item => item.id === 'mimo');
  assert.deepEqual(info.missing, []);
  assert(!JSON.stringify(info).includes('sample-secret'));
  assert.equal(info.voices.length, 9);
  assert(validCloudVoice(voice));
  let calls = 0;
  const request = async (url, {body}) => {
    calls++;
    assert.equal(JSON.parse(body).audio.voice, '冰糖');
    return Response.json({choices: [{message: {content: 'sample-secret'}}]});
  };
  await assert.rejects(synthesizeCloud(text, {voice}, signal, {env: {}, request}), /MIMO_API_KEY/u);
  await assert.rejects(synthesizeCloud(text, {voice: 'mimo:custom'}, signal, {env, request}), /UnknownVoice/u);
  assert.equal(calls, 0);
  await assert.rejects(synthesizeCloud(text, {voice}, signal, {env, request}), error =>
    error.message.includes('MissingAudio') && !error.message.includes('sample-secret'));
  assert.equal(calls, 1);
});

test('iFLYTEK joins WebSocket packets until status 2 and terminates on cancellation', async () => {
  let socket;
  class Socket extends EventEmitter {
    constructor(url, {headers}) {
      super();
      assert.match(url, /^wss:/u);
      assert.equal(headers['x-api-key'], 'test');
      socket = this;
    }
    send(body) { this.data = JSON.parse(body); }
    close() { this.emit('close'); }
    terminate() { this.terminated = true; this.close(); }
  }
  const voice = voiceFor('xfyun').name;
  const pending = synthesizeCloud(text, {voice}, signal, {env, Socket});
  socket.emit('open');
  assert.equal(Buffer.from(socket.data.data.text, 'base64').toString(), text);
  assert.equal(socket.data.business.vcn, 'xiaoyan');
  for (const status of [1, 2]) socket.emit('message', JSON.stringify({code: 0, data: {audio: b64, status}}));
  assert.deepEqual(await pending, Buffer.concat([mp3, mp3]));
  const controller = new AbortController();
  const aborted = synthesizeCloud(text, {voice}, controller.signal, {env, Socket});
  controller.abort();
  await assert.rejects(aborted, {name: 'AbortError'});
  assert.equal(socket.terminated, true);
});

test('missing credentials and invalid inputs fail before requests and upstream errors stay private', async () => {
  let calls = 0;
  const request = async () => { calls++; return new Response('secret', {status: 429}); };
  const voice = voiceFor('azure').name;
  await assert.rejects(synthesizeCloud(text, {voice}, signal, {env: {}, request}), /AZURE_SPEECH_KEY/u);
  await assert.rejects(synthesizeCloud(text, {voice}, signal, {env: {...env, AZURE_SPEECH_REGION: 'host/other'}, request}));
  assert.equal(calls, 0);
  await assert.rejects(synthesizeCloud(text, {voice}, signal, {env, request}), error =>
    error.message.includes('429') && !JSON.stringify(error).includes('secret'));
  assert.equal(calls, 1);
  await assert.rejects(synthesizeCloud(text, {voice: voiceFor('volc').name}, signal,
    {env, request: async () => new Response('data: {"code":0,"data":"YQ=="}')}), /IncompleteStream/u);
});

test('viewer assignments prepare and play audio, and disabling a service cancels pending synthesis', async t => {
  const key = 'GOOGLE_TTS_API_KEY';
  const original = process.env[key];
  t.after(() => {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  });
  const voice = voiceFor('google').name;
  const config = validateConfig({enabledProviders: ['google'], users: {Alice: {voice}}});
  const played = [];
  const item = {text, author: 'Alice', contentLanguage: 'ja', prefixPart: {text: '欢迎'}};
  const context = {config, platform: 'darwin', say: (value, options) => played.push(options.voice ?? value),
    playAudio: async (file, {gain}) => played.push([await readFile(file), gain])};
  delete process.env[key];
  await planAnnouncement(item, context).play();
  assert.equal(played[0], text);
  process.env[key] = 'sample-secret';
  assert(!JSON.stringify(providerInfo()).includes('sample-secret'));
  const pending = Promise.withResolvers();
  let first = true;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (first) {
      first = false;
      return Response.json({audioContent: b64});
    }
    pending.resolve(options.signal);
    return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason)));
  });
  config.users.Alice.playbackGain = 0.6;
  const plan = planAnnouncement(item, context);
  assert.deepEqual(plan.sources, ['google']);
  await plan.play(await plan.prepare(signal));
  assert.deepEqual(played[1], [mp3, 0.6]);
  config.users.Alice.playbackGain = 1;
  const queue = new SpeechQueue({...config, plan: entry => planAnnouncement(entry, context)});
  queue.enqueue(item);
  const inFlight = await pending.promise;
  config.enabledProviders = [];
  queue.updateLimits(config);
  assert(inFlight.aborted);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(played.at(-1), text);
  await queue.stop();
});
