import assert from 'node:assert/strict';
import {Socket} from 'node:net';
import test from 'node:test';
import {getGlobalDispatcher, setGlobalDispatcher} from 'undici';
import {configureFetchProxy, proxyOptions} from '../src/proxy.js';
import {lookupFishModel, synthesizeFishAudio} from '../src/fish-audio.js';

test('explicit proxies and opt-out take precedence over macOS settings', () => {
  const unexpected = () => assert.fail('Unexpected system proxy lookup');
  const env = {HTTPS_PROXY: 'http://proxy.example:8888', no_proxy: 'example.org'};
  assert.deepEqual(proxyOptions(env, 'darwin', unexpected), {
    httpProxy: '', httpsProxy: env.HTTPS_PROXY, noProxy: 'example.org,localhost,127.0.0.1,::1',
  });
  assert.equal(proxyOptions({...env, NODE_USE_ENV_PROXY: '0'}, 'darwin', unexpected), undefined);
  assert.equal(proxyOptions({}, 'win32', unexpected), undefined);
  assert.equal(proxyOptions({http_proxy: 'http://proxy:3128'}, 'win32').httpProxy, 'http://proxy:3128');
});

test('macOS reads enabled proxy endpoints and host exceptions', () => {
  const settings = `<dictionary> {
  ExceptionsList : <array> {
    0 : *.local
    1 : example.org
  }
  HTTPEnable : 0
  HTTPPort : 8000
  HTTPProxy : localhost
  HTTPSEnable : 1
  HTTPSPort : 8080
  HTTPSProxy : ::1
}`;
  assert.deepEqual(proxyOptions({}, 'darwin', () => settings), {
    httpProxy: '', httpsProxy: 'http://[::1]:8080', noProxy: 'localhost,127.0.0.1,::1,*.local,example.org',
  });
  assert.equal(proxyOptions({}, 'darwin', () => settings.replace('8080', '0')), undefined);
  assert.equal(proxyOptions({}, 'darwin', () => ''), undefined);
});

test('Fish Audio requests use the proxy while local and excluded targets stay direct', async t => {
  const original = getGlobalDispatcher();
  const env = process.env;
  process.env = {HTTPS_PROXY: 'http://127.0.0.1:8080', NO_PROXY: 'skip.example', FISH_AUDIO_S3_PRO_FREE_API_KEY: 'test'};
  t.after(() => {
    process.env = env;
    setGlobalDispatcher(original);
  });
  configureFetchProxy();
  const targets = [];
  t.mock.method(Socket.prototype, 'connect', function (options) {
    const {host, port} = Array.isArray(options) ? options[0] : options;
    targets.push([host, Number(port)]);
    queueMicrotask(() => this.destroy(new Error('Stop before connecting')));
    return this;
  });
  await assert.rejects(lookupFishModel('a'.repeat(32)), /fetch failed/u);
  await assert.rejects(synthesizeFishAudio('hello', {voice: 'fish:default'}, new AbortController().signal), /fetch failed/u);
  await assert.rejects(fetch('https://localhost:3210'), /fetch failed/u);
  await assert.rejects(fetch('https://skip.example'), /fetch failed/u);
  assert.deepEqual(targets, [['127.0.0.1', 8080], ['127.0.0.1', 8080], ['localhost', 3210], ['skip.example', 443]]);
});
