import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {get} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {validateConfig} from '../src/config.js';
import {startPluginUi, startUiServer} from '../src/ui-server.js';

test('existing configurations enable the local console without launching a browser', () => {
  assert.deepEqual(validateConfig({}).ui, {enabled: true, openBrowser: false, port: 3210});
  assert.deepEqual(validateConfig({ui: {port: 3211}}).ui, {enabled: true, openBrowser: false, port: 3211});
  assert.equal(validateConfig({ui: {enabled: false}}).ui.enabled, false);
  for (const ui of [null, [], {enabled: 'false'}, {openBrowser: 1}, {host: '0.0.0.0'},
    {port: '3210'}, {port: 0}, {port: 65536}, {port: 3.5}]) {
    assert.throws(() => validateConfig({ui}));
  }
});

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'blivechat-say-dist-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const path = join(root, 'config.json');
  await writeFile(path, '{"ui":{"port":3211}}');
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, 'index.html'), '<title>Console</title>');
  await writeFile(join(root, 'assets', 'app.js'), 'export default 1');
  const options = {root, log() {}, open: t.mock.fn(async () => {})};
  return {path, options};
}

test('serves the build and the plugin config on loopback, retaining API origin checks', async t => {
  const {path, options} = await fixture(t);
  const server = await startPluginUi(path, {...validateConfig({}).ui, port: 0}, options);
  t.after(() => server.close());
  const {port, address} = server.address();
  assert.equal(address, '127.0.0.1');
  assert.equal(options.open.mock.callCount(), 0);
  const url = `http://127.0.0.1:${port}`;
  assert.equal(await (await fetch(url)).text(), '<title>Console</title>');
  const script = await fetch(url + '/assets/app.js?v=1');
  assert.match(script.headers.get('content-type'), /javascript/u);
  assert.equal(await script.text(), 'export default 1');
  assert.equal((await fetch(url + '/config.json')).status, 404);
  assert.equal((await fetch(url + '/assets/..%2Fconfig.json')).status, 404);
  const settings = await (await fetch(url + '/api/settings')).json();
  assert.equal(settings.path, path);
  assert.equal(settings.config.ui.port, 3211);
  assert.equal((await fetch(url + '/api/settings', {headers: {Origin: 'https://example.org'}})).status, 403);
});

test('localhost and 127.0.0.1 share settings but each API request must use its own origin and port', async t => {
  const {path, options} = await fixture(t);
  const server = await startUiServer(path, {port: 0}, options);
  t.after(() => server.close());
  const {port} = server.address();
  const local = `http://localhost:${port}`;
  const ip = `http://127.0.0.1:${port}`;
  assert.equal(await (await fetch(local)).text(), '<title>Console</title>');
  const settings = await (await fetch(local + '/api/settings')).json();
  assert.equal(settings.path, path);
  const playbackGains = {...settings.config.default.playbackGains, native: 0.75};
  const saved = await fetch(local + '/api/audio-settings', {
    method: 'PUT', headers: {Origin: local, 'Content-Type': 'application/json'},
    body: JSON.stringify({playbackGains, revision: settings.audioRevision, fishAudioVoices: {}}),
  });
  assert.equal(saved.status, 200);
  assert.deepEqual((await (await fetch(ip + '/api/settings')).json()).config.default.playbackGains, playbackGains);
  assert.equal((await fetch(local + '/api/history', {headers: {Origin: local}})).status, 200);
  for (const origin of [ip, 'http://localhost:1', 'https://example.org', 'null']) {
    assert.equal((await fetch(local + '/api/settings', {headers: {Origin: origin}})).status, 403);
  }
  for (const host of [`localhost.example.org:${port}`, 'localhost:1', `192.168.1.1:${port}`]) {
    const status = await new Promise((resolve, reject) => {
      get(ip + '/api/settings', {headers: {Host: host}}, response => {
        response.resume();
        resolve(response.statusCode);
      }).on('error', reject);
    });
    assert.equal(status, 403);
  }
});

test('opens the browser only after binding the requested port and tolerates a failed launch', async t => {
  const {path, options} = await fixture(t);
  const warn = t.mock.fn();
  options.warn = warn;
  options.open = t.mock.fn(async () => { throw new Error('no browser'); });
  const server = await startUiServer(path, {port: 0, openBrowser: true}, options);
  t.after(() => server.close());
  const {port} = server.address();
  const url = `http://127.0.0.1:${port}`;
  assert.equal(options.open.mock.calls[0].arguments[0], url);
  assert.equal((await fetch(url)).status, 200);
  assert.match(warn.mock.calls[0].arguments[0], /no browser/u);
  const busy = await startPluginUi(path, {enabled: true, port, openBrowser: true}, options);
  assert.equal(busy, undefined);
  assert.match(warn.mock.calls[1].arguments[0], /已被占用/u);
  assert.equal(options.open.mock.callCount(), 1);
  assert.equal((await fetch(url)).status, 200);
});

test('disabling the console skips startup and a missing build only warns the plugin', async t => {
  const {path, options} = await fixture(t);
  options.warn = t.mock.fn();
  options.root = join(options.root, 'missing');
  const ui = {enabled: false, port: 0, openBrowser: true};
  assert.equal(await startPluginUi(path, ui, options), undefined);
  assert.equal(options.warn.mock.callCount(), 0);
  assert.equal(await startPluginUi(path, {...ui, enabled: true}, options), undefined);
  assert.match(options.warn.mock.calls[0].arguments[0], /npm run ui:build/u);
  assert.equal(options.open.mock.callCount(), 0);
});
