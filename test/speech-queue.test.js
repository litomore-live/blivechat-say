import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import test from 'node:test';
import {setImmediate as nextTurn} from 'node:timers/promises';
import {validateConfig} from '../src/config.js';
import {Command, formatMessage} from '../src/messages.js';
import {SpeechQueue} from '../src/queue.js';
import {planAnnouncement, previewSpeech} from '../src/speech.js';

function mockFish(t) {
  const key = 'FISH_AUDIO_S3_PRO_FREE_API_KEY';
  const original = process.env[key];
  process.env[key] = 'test';
  t.after(() => {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  });
  const requests = [];
  t.mock.method(globalThis, 'fetch', (url, {body, signal}) => {
    const {promise, resolve, reject} = Promise.withResolvers();
    requests.push({text: JSON.parse(body).text, signal, resolve, reject});
    return promise;
  });
  return requests;
}

test('Fish previews and queued announcements use the configured synthesis deadline', async t => {
  const requests = mockFish(t);
  const timer = t.mock.method(AbortSignal, 'timeout');
  const config = validateConfig({default: {voice: 'fish:default'}, fishAudioTimeoutSeconds: 75});
  const preview = previewSpeech('preview', {config, useExactVoice: true});
  requests[0].reject(new DOMException('timeout', 'TimeoutError'));
  await assert.rejects(preview, /合成超时（75 秒）/u);

  const plan = planAnnouncement({text: 'live'}, {config, platform: 'win32'});
  const pending = plan.prepare(new AbortController().signal);
  requests[1].resolve(new Response(new Uint8Array([0, 0])));
  await pending;
  assert.deepEqual(timer.mock.calls.map(call => call.arguments[0]), [75_000, 75_000]);
});

test('reports the first timeout once per announcement with its original chat and viewer', async t => {
  const requests = mockFish(t);
  const config = validateConfig({maxAgeSeconds: 60, fishAudioTimeoutSeconds: 60,
    default: {voice: 'fish:default', replacements: {GG: '加油'}}, users: {Alice: {chatBodyOnly: true}}});
  let now = 0;
  const failures = [];
  const queue = new SpeechQueue({...config, now: () => now,
    plan: item => planAnnouncement(item, {config}),
    onError: (error, {author, roomId, originalContent}) => failures.push([error.message, author, roomId, originalContent]),
  });
  for (const content of ['GG 1', 'GG 2']) {
    queue.enqueue(formatMessage({cmd: Command.TEXT, extra: {roomId: 42},
      data: ['', 1, 'Alice', 0, content, 0, false, 1, false, true, 0, 'id', '', 0]}, config));
  }
  assert.deepEqual(requests.map(request => request.text), ['加油 1', '加油 2']);
  now = 60_001;
  requests[0].reject(new DOMException('timeout', 'TimeoutError'));
  await nextTurn();
  assert.equal(requests[1].signal.aborted, true);
  requests[1].reject(requests[1].signal.reason);
  await nextTurn();
  assert.deepEqual(failures, [
    ['Fish Audio 合成超时（60 秒）', 'Alice', 42, 'GG 1'],
    ['播报队列等待超时（60 秒）', 'Alice', 42, 'GG 2'],
  ]);
  await queue.stop();
});

test('turning Fish off replaces ready and in-flight Fish audio without interrupting the current speaker', async t => {
  const requests = mockFish(t);
  const config = validateConfig({default: {voice: 'local'}, users: {Alice: {voice: 'fish:default'}}});
  const played = [];
  const errors = [];
  const start = Promise.withResolvers();
  const queue = new SpeechQueue({...config, onError: error => errors.push(error),
    plan: item => planAnnouncement(item, {config, platform: 'darwin',
      say(text, {voice}) { played.push([text, voice]); if (text === 'first') return start.promise; },
      playAudio: () => played.push('stale audio'),
    }),
  });
  queue.enqueue({text: 'first'});
  queue.enqueue({text: 'ready', author: 'Alice'});
  queue.enqueue({text: 'loading', author: 'Alice'});
  requests[0].resolve(new Response('fish'));
  await nextTurn();
  config.fishAudioEnabled = false;
  queue.updateLimits(config);
  assert.equal(requests[1].signal.aborted, true);
  requests[1].reject(requests[1].signal.reason);
  await nextTurn();
  assert.deepEqual(played, [['first', 'local']]);
  start.resolve();
  await nextTurn();
  assert.deepEqual(played, [['first', 'local'], ['ready', 'local'], ['loading', 'local']]);
  assert.deepEqual(errors, []);
  assert.equal(requests.length, 2);
  await queue.stop();
});

test('native and Edge speech bypass Fish, then the oldest ready message plays without interruption', {timeout: 3000}, async t => {
  const requests = mockFish(t);
  const config = validateConfig({
    default: {voice: 'local', audioDevice: 'test device', playbackGains: {edge: 0.5, fish: 1.5}},
    users: {Alice: {voice: 'fish:default'}, Bob: {voice: 'edge:en'}},
  }, 'darwin');
  const played = [];
  const edgeStarted = Promise.withResolvers();
  const finishEdge = Promise.withResolvers();
  const done = Promise.withResolvers();
  const errors = [];
  const queue = new SpeechQueue({...config, onError: error => errors.push(error),
    plan: item => planAnnouncement(item, {
      config, platform: 'darwin',
      say(text) {
        played.push(text);
        if (text === 'last') done.resolve();
      },
      async runEdge(command, args, {input}) {
        const {text, file, voice} = JSON.parse(input);
        assert.equal(voice, 'en');
        await writeFile(file, text);
      },
      async playAudio(file, {gain, audioDevice}) {
        const text = await readFile(file, 'utf8');
        played.push([text, gain, audioDevice]);
        if (text === 'edge') {
          edgeStarted.resolve();
          await finishEdge.promise;
        }
      },
    }),
  });
  t.after(() => queue.stop());
  queue.enqueue({author: 'Alice', text: 'fish'});
  queue.enqueue({author: 'Alice', text: 'fish'});
  queue.enqueue({author: 'Bob', text: 'edge'});
  queue.enqueue({text: 'local'});
  assert.deepEqual(played, ['local']);
  await edgeStarted.promise;
  assert.equal(requests.length, 1);
  requests[0].resolve(new Response('fish'));
  queue.enqueue({text: 'last'});
  await nextTurn();
  assert.deepEqual(played, ['local', ['edge', 0.5, 'test device']]);
  finishEdge.resolve();
  await done.promise;
  assert.deepEqual(played, ['local', ['edge', 0.5, 'test device'], ['fish', 1.5, 'test device'], 'last']);
  assert.deepEqual(errors, []);
});

test('prepares an entire mixed announcement before playing its name and body together', {timeout: 3000}, async t => {
  const config = validateConfig({default: {voice: 'local'}});
  const ready = Promise.withResolvers();
  const done = Promise.withResolvers();
  const played = [];
  const queue = new SpeechQueue({...config, onError: done.reject,
    plan: item => planAnnouncement(item, {
      config, platform: 'darwin',
      say: text => played.push(text),
      async runEdge(command, args, {input}) {
        const {text, file} = JSON.parse(input);
        await ready.promise;
        await writeFile(file, text);
      },
      async playAudio(file) {
        played.push(await readFile(file, 'utf8'));
        done.resolve();
      },
    }),
  });
  t.after(() => queue.stop());
  queue.enqueue({text: 'Alice hello', voice: 'edge:en', prefixPart: {text: 'Alice'}});
  queue.enqueue({text: 'fast'});
  assert.deepEqual(played, ['fast']);
  ready.resolve();
  await done.promise;
  assert.deepEqual(played, ['fast', 'Alice', 'hello']);
});

test('limits concurrent requests per provider and recovers from failures, eviction, expiry and stop', async t => {
  const requests = mockFish(t);
  const config = validateConfig({default: {voice: 'fish:default'}, maxQueueSize: 3, maxAgeSeconds: 1});
  let now = 0;
  const errors = [];
  const played = [];
  const queue = new SpeechQueue({...config, now: () => now, onError: error => errors.push(error.message),
    plan: item => planAnnouncement(item, {config, platform: 'darwin', playAudio: () => played.push('fish')}),
  });
  for (const text of ['a', 'b', 'c']) queue.enqueue({text});
  assert.deepEqual(requests.map(r => r.text), ['a', 'b']);
  requests[1].resolve(new Response(null, {status: 429}));
  await nextTurn();
  assert.match(errors[0], /429/u);
  assert.equal(requests[2].text, 'c');

  queue.updateLimits({maxQueueSize: 1, maxAgeSeconds: 1});
  assert.equal(requests[0].signal.aborted, true);
  requests[0].reject(new Error('discarded'));
  now = 2000;
  requests[2].resolve(new Response('expired'));
  await nextTurn();
  assert.equal(queue.pending.length, 0);
  queue.enqueue({text: 'd'});
  queue.enqueue({text: 'e'});
  assert.equal(requests[3].signal.aborted, true);
  const stopped = queue.stop();
  assert.equal(requests[4].signal.aborted, true);
  requests[3].reject(new Error('cancelled'));
  requests[4].resolve(new Response('late'));
  await stopped;
  assert.deepEqual(played, []);
  assert.equal(errors.length, 2);
  assert.match(errors[1], /队列等待超时（1 秒）/u);
  assert.equal(queue.pending.length, 0);
});

test('rechecks the introduction and the selected voice when playback order changes', async t => {
  const requests = mockFish(t);
  const config = validateConfig({users: {Alice: {voice: 'fish:default'}}});
  const played = [];
  const queue = new SpeechQueue({...config,
    plan: item => planAnnouncement(item, {
      config, platform: 'darwin', say: (text, {voice}) => played.push([text, voice]), playAudio: () => played.push('fish'),
    }),
  });
  const chat = body => ({text: 'Alice says ' + body, author: 'Alice', chat: {uid: 1, roomId: 2, body}});
  queue.enqueue({...chat('first'), voice: 'local'});
  queue.enqueue(chat('second'));
  queue.enqueue({text: 'other'});
  await nextTurn();
  assert.equal(requests[0].text, 'second');
  requests[0].resolve(new Response('second'));
  await nextTurn();
  assert.equal(requests[1].text, 'Alice says second');
  config.users.Alice.voice = 'updated';
  requests[1].resolve(new Response('old voice'));
  await nextTurn();
  assert.deepEqual(played, [['Alice says first', 'local'], ['other', undefined], ['Alice says second', 'updated']]);
  await queue.stop();
});

test('a second Fish request can finish first while Edge has independent capacity', {timeout: 3000}, async t => {
  const requests = mockFish(t);
  const config = validateConfig({default: {voice: 'fish:default'}});
  const edge = Promise.withResolvers();
  const played = Promise.withResolvers();
  const queue = new SpeechQueue({...config, onError: played.reject,
    plan: item => planAnnouncement(item, {
      config, platform: 'darwin',
      runEdge(command, args, {signal}) {
        edge.resolve(signal);
        return new Promise(resolve => signal.addEventListener('abort', resolve, {once: true}));
      },
      async playAudio(file) { played.resolve(await readFile(file, 'utf8')); },
    }),
  });
  queue.enqueue({text: 'slow'});
  queue.enqueue({text: 'fast'});
  queue.enqueue({text: 'edge', voice: 'edge:en'});
  const signal = await edge.promise;
  requests[1].resolve(new Response('fast'));
  assert.equal(await played.promise, 'fast');
  const stopped = queue.stop();
  assert.equal(signal.aborted, true);
  requests[0].resolve(new Response('late'));
  await stopped;
  assert.equal(queue.preparing.size, 0);
});

test('Windows preparation exports Edge MP3 without playing and wraps Fish PCM as WAV', async t => {
  const requests = mockFish(t);
  const config = validateConfig({default: {volume: 50}}, 'win32');
  const signal = new AbortController().signal;
  const context = {config, platform: 'win32', runEdge: async (command, args, {input}) => {
    const {playWindows, file, volume} = JSON.parse(input);
    assert.equal(playWindows, false);
    assert.equal(volume, '-50%');
    await writeFile(file, 'mp3');
  }};
  const edge = planAnnouncement({voice: 'edge:en', text: 'hello'}, context);
  const [mp3] = await edge.prepare(signal);
  assert.equal(mp3.toString(), 'mp3');
  const fish = planAnnouncement({voice: 'fish:default', text: 'hello'}, context);
  const pending = fish.prepare(signal);
  const pcm = Buffer.from([1, 2, 3, 4]);
  requests[0].resolve(new Response(pcm));
  const [wav] = await pending;
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.deepEqual(wav.subarray(44), pcm);
});
