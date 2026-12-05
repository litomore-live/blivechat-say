import assert from 'node:assert/strict';
import {once} from 'node:events';
import http from 'node:http';
import {Duplex, PassThrough} from 'node:stream';
import {setImmediate as nextTurn} from 'node:timers/promises';
import test from 'node:test';
import WebSocket, {WebSocketServer} from 'ws';
import {validateConfig, speechOptions} from '../src/config.js';
import {Command, cleanText, formatMessage, previewGift} from '../src/messages.js';
import {SpeechQueue} from '../src/queue.js';
import {connectPlugin, maintainPluginConnection} from '../src/client.js';
import {speakAnnouncement} from '../src/speech.js';
import {createVoiceCatalog} from '../src/voice-selection.js';

const formattedText = (message, config) => formatMessage(message, config)?.text ?? null;

function danmaku(content = '你好', extra = {}) {
  return {cmd: Command.TEXT, data: ['', 1, '小明', 0, content, 0, false, 1, false, true, 0, 'id', '', 0, {}, 0, 'uid', '', false], extra};
}

test('combines separately detected name and body languages for each announcement', () => {
  const config = validateConfig({});
  for (const [author, content, language, text] of [
    ['小明', 'Hello', 'zh', '小明说，Hello'],
    ['一果Old', 'Hello', 'zh', '一果Old说，Hello'],
    ['Alice', '🌟 Old_一果42', 'zh', 'Alice说，🌟 Old_一果42'],
    ['Alice', 'Hello', 'en', 'Alice says, Hello'],
    ['さくら', 'Hello', 'ja', 'さくらさんが言いました。Hello'],
    ['민수', 'Hello', 'ko', '민수 님의 메시지. Hello'],
    ['Alice', '안녕하세요', 'ko', 'Alice 님의 메시지. 안녕하세요'],
    ['Alice', '你好', 'zh', 'Alice说，你好'],
    ['Alice', 'こんにちは', 'ja', 'Aliceさんが言いました。こんにちは'],
    ['Alice_42', '🎉', 'en', 'Alice_42 says, 🎉'],
    ['bili_1276872634578', '今天有123人', 'zh', 'bili 4 5 7 8说，今天有123人'],
    ['10023_bili', '你好', 'zh', 'bili 0 0 2 3说，你好'],
    ['bili_07', '你好', 'zh', 'bili 0 7说，你好'],
    ['bili_123号', '你好', 'zh', 'bili_123号说，你好'],
    ['Привет', '你好', 'ru', 'Привет说，你好'],
  ]) {
    const message = danmaku(content);
    message.data[2] = author;
    const announcement = formatMessage(message, config);
    assert.equal(announcement.text, text);
    assert.equal(announcement.language, language);
    assert.equal(announcement.author, author);
  }
  for (const [author, language, text] of [
    ['一果Old', 'zh', '一果Old进入了直播间'],
    ['山田さんOld', 'ja', '山田さんOldさんが入室しました'],
    ['민수漢字Old', 'ko', '민수漢字Old 님이 입장했습니다'],
    ['さくら', 'ja', 'さくらさんが入室しました'],
    ['민수', 'ko', '민수 님이 입장했습니다'],
  ]) {
    assert.deepEqual(formatMessage({cmd: Command.ENTER, data: {authorName: author}}, config), {text, language, author});
  }
});

test('reads numeric bili IDs in the default voice and selects the message voice from its content', async () => {
  const catalog = createVoiceCatalog([
    {name: 'Meijia', languageCode: 'zh_TW'}, {name: 'English', culture: 'en-US'}, {name: 'Kyoko', languageCode: 'ja_JP'},
  ]);
  const authorName = 'bili_123123';
  const config = validateConfig({default: {voice: 'Meijia'}, users: {[authorName]: {voice: 'English'}}});
  const chat = danmaku('Hello');
  chat.data[2] = authorName;
  const emoji = danmaku('🎉');
  emoji.data[2] = '07_bili';
  for (const [message, language, expected] of [
    [{cmd: Command.ENTER, data: {authorName}}, undefined, [['bili 3 1 2 3进入了直播间', 'Meijia']]],
    [emoji, undefined, [['bili 0 7说，🎉', 'Meijia']]],
    [chat, 'en', [['bili 3 1 2 3', 'Meijia'], ['says, Hello', 'English']]],
    [{cmd: Command.SUPER_CHAT, data: {authorName, price: 30, content: 'こんにちは'}}, 'ja',
      [['bili 3 1 2 3', 'Meijia'], ['さんから30人民元のスーパーチャットです。こんにちは', 'Kyoko']]],
  ]) {
    const announcement = formatMessage(message, config);
    assert.equal(announcement.language, language);
    const calls = [];
    await speakAnnouncement(announcement, {config, catalog, say: (text, {voice}) => calls.push([text, voice])});
    assert.deepEqual(calls, expected);
  }
  const aliasConfig = validateConfig({users: {[authorName]: {spokenName: 'さくら'}}});
  assert.equal(formatMessage(chat, aliasConfig).language, 'ja');
});

test('overrides individual global readings and takes the longest literal match in one pass', () => {
  const config = validateConfig({
    default: {replacements: {'233': '哈哈哈', 'B站': '哔哩哔哩', 'B站直播': '频道', '[doge]': '', x: '$&', y: 'x', GG: '胜利'}},
    users: {'小明': {replacements: {'233': '笑死我了', GG: 'GG'}}},
  });
  const message = danmaku('B站直播 B站 233[doge]233 xy GG gg');
  assert.equal(formatMessage(message, config).chat.body, '频道 哔哩哔哩 笑死我了笑死我了 $&x GG gg');
  message.data[2] = '小红';
  assert.equal(formatMessage(message, config).chat.body, '频道 哔哩哔哩 哈哈哈哈哈哈 $&x 胜利 gg');
  assert.equal(formatMessage(danmaku('[doge]'), config), null);
  const superChat = {cmd: Command.SUPER_CHAT, data: {authorName: '小明', price: 30, content: '233'}};
  assert.equal(formattedText(superChat, config), '小明发送了30元的醒目留言，笑死我了');
  superChat.data.content = '[doge]';
  assert.equal(formattedText(superChat, config), '小明发送了30元的醒目留言');
});

test('uses spoken readings before language detection, sanitizing and truncation', () => {
  const config = validateConfig({maxLength: 6, default: {replacements: {'remove this': '', GG: 'こんにちは', X: '[[x]]'}}});
  const chat = formatMessage(danmaku('remove thisGG'), config);
  assert.equal(chat.chat.body, 'こんにちは');
  assert.equal(chat.language, 'ja');
  assert.equal(formatMessage(danmaku('XX'), config).chat.body, '［［x］］［…');
});

test('speaks aliases while keeping original names for filters, speaker identity and viewer rules', async () => {
  const config = validateConfig({
    users: {'小明': {spokenName: 'Alice', replacements: {GG: 'Hello'}}, '小红': {spokenName: 'Alice'}},
    default: {replacements: {Alice: 'everyone'}}, ignoredUsers: ['Alice'], ignoredEnterUsers: ['小红'],
  });
  const spoken = [];
  const queue = new SpeechQueue({...config, speak: async ({text, author}) => spoken.push([author, text])});
  queue.enqueue(formatMessage(danmaku('GG'), config));
  queue.enqueue(formatMessage(danmaku('GG Alice'), config));
  for (const authorName of ['小明', '小红']) {
    queue.enqueue(formatMessage({cmd: Command.FOLLOW, data: {authorName}}, config));
  }
  await nextTurn();
  assert.deepEqual(spoken, [
    ['小明', 'Alice says, Hello'], ['小明', 'Hello everyone'],
    ['小明', 'Alice followed the channel'], ['小红', 'Alice followed the channel'],
  ]);
  assert.equal(formattedText({cmd: Command.ENTER, data: {authorName: '小红'}}, config), null);
});

test('reads the introduction in the global voice and foreign content in a matching installed voice', async () => {
  const catalog = createVoiceCatalog([
    {name: 'Meijia', languageCode: 'zh_TW'}, {name: 'Yue', languageCode: 'zh_CN'},
    {name: 'Majed', languageCode: 'ar_001'}, {name: 'French', culture: 'fr-FR'},
  ]);
  const users = {LitoMore: {voice: 'Yue'}};
  const arabic = danmaku('الله أكبر');
  arabic.data[2] = 'LitoMore';
  const french = {cmd: Command.SUPER_CHAT, data: {authorName: 'LitoMore', content: 'Bonjour tout le monde', price: 30}};
  for (const [message, maxLength, stopped, expected] of [
    [arabic, 120, false, [['LitoMore说，', 'Meijia'], ['الله أكبر', 'Majed']]],
    [french, 120, false, [['LitoMore发送了30元的醒目留言，', 'Meijia'], ['Bonjour tout le monde', 'French']]],
    [arabic, 120, true, [['LitoMore说，', 'Meijia']]],
    [arabic, 8, false, [['LitoMore…', 'Meijia']]],
    [arabic, 13, false, [['LitoMore说，', 'Meijia'], ['الل…', 'Majed']]],
    [danmaku('Привет всем'), 120, false, [['小明说，Привет всем', 'Meijia']]],
  ]) {
    const config = validateConfig({default: {voice: 'Meijia'}, users, maxLength});
    const calls = [];
    await speakAnnouncement(formatMessage(message, config), {config, catalog, isStopped: () => stopped,
      say: (text, {voice}) => calls.push([text, voice])});
    assert.deepEqual(calls, expected);
  }
});

test('announces English usernames entering in Chinese, including when no voice is configured', async () => {
  const catalog = createVoiceCatalog([
    {name: 'Meijia', languageCode: 'zh_TW'}, {name: 'English', culture: 'en-US'},
  ]);
  const authorName = 'Alice_42';
  const enter = {cmd: Command.ENTER, data: {authorName}};
  const follow = {cmd: Command.FOLLOW, data: {authorName}};
  for (const [event, preferred, expectedText, expectedVoice] of [
    [enter, 'English', 'Alice_42进入了直播间', 'Meijia'],
    [enter, '', 'Alice_42进入了直播间', 'Meijia'],
    [follow, 'English', 'Alice_42 followed the channel', 'English'],
    [follow, '', 'Alice_42 followed the channel', undefined],
  ]) {
    const config = validateConfig({default: {voice: preferred}});
    const calls = [];
    await speakAnnouncement(formatMessage(event, config), {config, catalog, say: (text, {voice}) => calls.push([text, voice])});
    assert.deepEqual(calls, [[expectedText, expectedVoice]]);
  }
});

test('a mixed English announcement uses one compatible voice and unsupported languages use the global default', async () => {
  const catalog = createVoiceCatalog([
    {name: 'Meijia', languageCode: 'zh_TW'}, {name: 'Sinji', languageCode: 'yue_HK'},
    {name: 'English', culture: 'en-US'}, {name: '日本語', languageCode: 'ja_JP'}, {name: '한국어', culture: 'ko-KR'},
  ]);
  const users = {Alice: {voice: 'Sinji'}, 'Привет': {voice: '日本語'}};
  const config = validateConfig({default: {voice: 'Meijia'}, users});
  for (const [author, body, expected] of [
    ['Alice', '欢迎回来', 'Sinji'], ['Alice', 'Hello', 'English'], ['小明', 'Hello', 'Meijia'],
    ['さくら', 'Hello', '日本語'], ['민수', 'Hello', '한국어'],
    ['Alice', 'Bonjour tout le monde', 'Meijia'], ['Привет', 'Hello', 'Meijia'],
  ]) {
    const message = danmaku(body);
    message.data[2] = author;
    const announcement = formatMessage(message, config);
    const calls = [];
    await speakAnnouncement(announcement, {config, catalog, say: (text, {voice}) => calls.push([text, voice])});
    assert.deepEqual(calls, [[announcement.text, expected]]);
  }
  const systemDefault = validateConfig({default: {voice: '', rate: 180}, users}, 'darwin');
  assert.deepEqual(speechOptions(systemDefault, {platform: 'darwin', author: 'Alice', catalog, language: 'fr'}),
    {skipRunningCheck: true, rate: 180});
});

test('a Chinese name and Japanese message split before the connector and honor truncation and cancellation', async () => {
  const catalog = createVoiceCatalog([{name: 'Meijia', languageCode: 'zh_TW'}, {name: 'Kyoko', languageCode: 'ja_JP'}]);
  for (const [maxLength, stopAfterName, expected] of [
    [120, false, [['小明', 'Meijia'], ['さんが言いました。こんにちは', 'Kyoko']]],
    [120, true, [['小明', 'Meijia']]],
    [1, false, [['小…', 'Meijia']]],
  ]) {
    const config = validateConfig({default: {voice: 'Meijia'}, maxLength});
    const message = formatMessage(danmaku('こんにちは'), config);
    const calls = [];
    await speakAnnouncement(message, {config, catalog, isStopped: () => stopAfterName,
      say: (text, {voice}) => calls.push([text, voice])});
    assert.deepEqual(calls, expected);
  }
});

test('submits the Chinese name and Japanese connector and body as one playback request', async () => {
  const config = validateConfig({default: {voice: 'Meijia', rate: 3}});
  const catalog = createVoiceCatalog([{name: 'Meijia', languageCode: 'zh_TW'}, {name: 'Kyoko', languageCode: 'ja_JP'}]);
  const calls = [];
  await speakAnnouncement(formatMessage(danmaku('こんにちは'), config), {
    config, catalog, saySegments: (...args) => calls.push(args),
  });
  assert.deepEqual(calls, [[[
    {text: '小明', voice: 'Meijia'}, {text: 'さんが言いました。こんにちは', voice: 'Kyoko'},
  ], {rate: 3, skipRunningCheck: true}]]);
});

test('decodes actual SDK array positions and excludes synthetic, mirrored, gift and emoticon messages', () => {
  const config = validateConfig({});
  assert.equal(formattedText(danmaku(), config), '小明说，你好');
  assert.equal(formattedText(danmaku('你好', {isFromPlugin: true}), config), null);
  for (const [index, value] of [[6, true], [13, 1], [18, true]]) {
    const message = danmaku();
    message.data[index] = value;
    assert.equal(formattedText(message, config), null);
  }
  const oldMessage = danmaku();
  oldMessage.data.pop(); // Before SDK added isMirror.
  assert.equal(formattedText(oldMessage, config), '小明说，你好');
  assert.equal(formattedText(danmaku('   '), config), null);
  const filtered = validateConfig({roomIds: [123]});
  assert.equal(formattedText(danmaku('你好', {roomId: 456}), filtered), null);
  assert.equal(formattedText(danmaku('你好', {roomId: 123}), filtered), '小明说，你好');
});

test('formats SC, paid/free gifts and guard ranks with event switches', () => {
  const config = validateConfig({events: {paidGift: true, member: true}});
  assert.equal(formattedText({cmd: Command.SUPER_CHAT, data: {authorName: '小明', content: '加油', price: 30}}, config), '小明发送了30元的醒目留言，加油');
  const gift = {cmd: Command.GIFT, data: {authorName: '小明', num: 2, giftName: '礼物', totalCoin: 2000}};
  assert.equal(formattedText(gift, config), '小明赠送了2个礼物');
  gift.data.totalCoin = 0;
  assert.equal(formattedText(gift, config), null);
  for (const [privilegeType, name] of [[1, '总督'], [2, '提督'], [3, '舰长']]) {
    assert.equal(formattedText({cmd: Command.MEMBER, data: {authorName: '小明', privilegeType}}, config), `小明开通了${name}`);
  }
});

test('normalizes speech and validates platform-specific options and event switches', () => {
  assert.equal(cleanText(' A\n\u0000 B [[rate 900]]', 100), 'A B ［［rate 900］］');
  assert.equal(cleanText('😀你好', 2), '😀你…');
  assert.throws(() => validateConfig({maxQueueSize: 0}));
  assert.throws(() => validateConfig({events: {text: 'true'}}));
  assert.throws(() => validateConfig({events: []}));
  assert.throws(() => validateConfig({default: {rate: 200}}, 'win32'));
  assert.throws(() => validateConfig({default: {volume: 50}}, 'darwin'));
  assert.throws(() => validateConfig({default: {audioDevice: '1'}}, 'win32'));
  const config = validateConfig({default: {rate: 0, volume: 50}}, 'win32');
  assert.deepEqual(speechOptions(config, {platform: 'win32'}), {skipRunningCheck: true, rate: 0, volume: 50});
});

for (const [cmd, template, text] of [[Command.FOLLOW, 'follow', '小明关注了直播间'], [Command.ENTER, 'enter', '小明进入了直播间'],
  [Command.LIKE, 'like', '小明点赞了直播间']]) {
  test(`announces ${template} events and honors event, room and plugin filters`, () => {
    const event = {cmd, data: {authorName: '小明'}, extra: {roomId: 123}};
    assert.equal(formattedText(event, validateConfig({})), text);
    assert.equal(formattedText(event, validateConfig({events: {[template]: false}})), null);
    assert.equal(formattedText(event, validateConfig({roomIds: [456]})), null);
    assert.equal(formattedText({...event, extra: {isFromPlugin: true}}, validateConfig({})), null);
    for (const authorName of ['', '  ', null, 1]) {
      assert.equal(formattedText({...event, data: {authorName}}, validateConfig({})), null);
    }
  });
}

test('skips every announcement from exact names in ignoredUsers', () => {
  const config = validateConfig({ignoredUsers: ['小明', '小红'], events: {paidGift: true, freeGift: true, member: true}});
  const authorName = '小红';
  for (const message of [
    danmaku(),
    ...[Command.ENTER, Command.FOLLOW, Command.LIKE].map(cmd => ({cmd, data: {authorName}})),
    {cmd: Command.SUPER_CHAT, data: {authorName, content: '你好', price: 30}},
    {cmd: Command.GIFT, data: {authorName, giftName: '礼物', totalCoin: 1000}},
    {cmd: Command.GIFT, data: {authorName, giftName: '礼物', totalCoin: 0}},
    {cmd: Command.MEMBER, data: {authorName, privilegeType: 3}},
  ]) {
    assert.equal(formatMessage(message, config), null);
  }
  const other = danmaku('小红你好');
  other.data[2] = '小明同学';
  assert.equal(formattedText(other, config), '小明同学说，小红你好');
});

test('skips only entry announcements for exact names in ignoredEnterUsers', () => {
  const config = validateConfig({ignoredEnterUsers: ['小明', '小红']});
  const enter = authorName => formattedText({cmd: Command.ENTER, data: {authorName}}, config);
  assert.equal(enter('小明'), null);
  assert.equal(enter('小红'), null);
  assert.equal(enter('小明同学'), '小明同学进入了直播间');
  assert.equal(formattedText(danmaku(), config), '小明说，你好');
  assert.equal(formattedText({cmd: Command.FOLLOW, data: {authorName: '小明'}}, config), '小明关注了直播间');
});

test('serializes speech, drops oldest pending messages, survives failures and stops pending work', async () => {
  const spoken = [];
  const errors = [];
  let release;
  let cancelled = false;
  const queue = new SpeechQueue({maxQueueSize: 2, maxAgeSeconds: 30, onError: error => errors.push(error.message),
    speak: async ({text}) => {
      spoken.push(text);
      if (text === 'first') await new Promise(resolve => { release = resolve; });
      if (text === 'bad') throw new Error('speech failed');
    }, cancel: async () => { cancelled = true; },
  });
  for (const text of ['first', 'discarded', 'bad', 'last']) queue.enqueue({text});
  assert.deepEqual(spoken, ['first']);
  release();
  await nextTurn();
  assert.deepEqual(spoken, ['first', 'bad', 'last']);
  assert.deepEqual(errors, ['speech failed']);
  queue.enqueue({text: 'first'});
  queue.enqueue({text: 'never'});
  await queue.stop();
  release();
  await nextTurn();
  queue.enqueue({text: 'also never'});
  assert.equal(cancelled, true);
  assert.deepEqual(spoken, ['first', 'bad', 'last', 'first']);
});

test('skips stale speech waiting behind a long utterance', async () => {
  let now = 0;
  let release;
  const spoken = [];
  const queue = new SpeechQueue({maxQueueSize: 5, maxAgeSeconds: 1, now: () => now, cancel: async () => {},
    speak: async ({text}) => { spoken.push(text); await new Promise(resolve => { release = resolve; }); },
  });
  queue.enqueue({text: 'first'});
  queue.enqueue({text: 'expired'});
  now = 2000;
  release();
  await nextTurn();
  assert.deepEqual(spoken, ['first']);
  await queue.stop();
});

test('reads only the body of consecutive chat from the same speaker in the same room', async () => {
  const config = validateConfig({maxQueueSize: 20, maxLength: 8, default: {voice: 'Meijia'}});
  const catalog = createVoiceCatalog([{name: 'Meijia', languageCode: 'zh_TW'}, {name: 'Kyoko', languageCode: 'ja_JP'}]);
  const spoken = [];
  const queue = new SpeechQueue({...config, speak: item => speakAnnouncement(item, {
    config, catalog, say: (text, {voice}) => spoken.push([text, voice]),
  })});
  function chat(body, uid = '1', roomId = 123, author = '小明') {
    const message = danmaku(body, {roomId});
    message.data[2] = author;
    message.data[16] = uid;
    queue.enqueue(formatMessage(message, config));
  }
  chat('大家好');
  chat('こんにちは');
  chat('こんにちは');
  chat('一二三四五六七八九');
  chat('一二三四五六七九十');
  chat('你好', '2', 123, '小红');
  chat('回来啦');
  chat('回来啦', '3');
  chat('回来啦', '3', 456);
  queue.enqueue(formatMessage({cmd: Command.LIKE, data: {authorName: '小明'}}, config));
  chat('谢谢', '3', 456);
  await nextTurn();
  assert.deepEqual(spoken, [
    ['小明说，大家好', 'Meijia'], ['こんにちは', 'Kyoko'],
    ['一二三四五六七八…', 'Meijia'], ['一二三四五六七九…', 'Meijia'],
    ['小红说，你好', 'Meijia'], ['小明说，回来啦', 'Meijia'],
    ['小明说，回来啦', 'Meijia'], ['小明说，回来啦', 'Meijia'],
    ['小明点赞了直播间', 'Meijia'], ['小明说，谢谢', 'Meijia'],
  ]);
});

function mockHost(t, options = {}) {
  // Real HTTP upgrade and WebSocket framing over streams; no TCP listener required.
  const httpServer = http.createServer();
  const server = new WebSocketServer({server: httpServer, ...options});
  t.after(() => {
    for (const peer of server.clients) peer.terminate();
    server.close();
    httpServer.close();
  });
  function createSocket(url, settings) {
    const incoming = new PassThrough();
    const outgoing = new PassThrough();
    const clientStream = Duplex.from({readable: incoming, writable: outgoing});
    const serverStream = Duplex.from({readable: outgoing, writable: incoming});
    httpServer.emit('connection', serverStream);
    t.after(() => {
      clientStream.destroy();
      serverStream.destroy();
    });
    return new WebSocket(url, {...settings, createConnection: () => clientStream});
  }
  return {server, createSocket};
}

async function mockConnection(t, options = {}) {
  const {server, createSocket} = mockHost(t);
  const received = [];
  let stopped = false;
  let finish;
  const done = new Promise(resolve => { finish = resolve; });
  const connected = once(server, 'connection');
  const client = connectPlugin({port: 12450, token: 'test-token', config: validateConfig({}),
    createSocket,
    queue: {enqueue: ({text, author}) => received.push({text, author}), stop: async () => { stopped = true; }}, log: () => {},
    onStop: finish, ...options,
  });
  t.after(() => client.stop());
  const [peer, request] = await connected;
  return {client, peer, request, received, done, isStopped: () => stopped};
}

test('authenticates, waits for INIT, accepts binary JSON, sends heartbeat and stops on disconnect', {timeout: 5000}, async t => {
  const {peer, request, received, done, isStopped} = await mockConnection(t, {heartbeatMs: 20});
  assert.equal(request.headers.authorization, 'Bearer test-token');
  peer.send(JSON.stringify(danmaku('初始化前')));
  peer.send(Buffer.from(JSON.stringify({cmd: Command.INIT, data: {sdkVersion: '1.0.1', blcVersion: '1.10.2'}})));
  peer.send('invalid json');
  peer.send(Buffer.from(JSON.stringify(danmaku())));
  const [raw] = await once(peer, 'message');
  assert.deepEqual(JSON.parse(raw.toString()), {cmd: 0, data: {}});
  assert.deepEqual(received, [{text: '小明说，你好', author: '小明'}]);
  peer.close();
  assert.equal(await done, undefined);
  assert.equal(isStopped(), true);
});

test('rejects an incompatible SDK before reading messages', {timeout: 5000}, async t => {
  const {peer, received, done} = await mockConnection(t);
  peer.send(JSON.stringify({cmd: Command.INIT, data: {sdkVersion: '2.0.0'}}));
  peer.send(JSON.stringify(danmaku()));
  assert.match((await done).message, /SDK/u);
  assert.deepEqual(received, []);
});

test('uses the resolved announcement language and the global fallback at playback', {timeout: 5000}, async t => {
  const catalog = createVoiceCatalog([
    {name: '中文', languageCode: 'zh_CN'}, {name: '日本語', languageCode: 'ja_JP'}, {name: '한국어', culture: 'ko-KR'},
  ]);
  const config = validateConfig({default: {voice: '中文'}, users: {'小明': {voice: '日本語'}}});
  const spoken = [];
  const queue = new SpeechQueue({...config, cancel: async () => {}, speak: message => speakAnnouncement(message, {
    config, catalog, say: (text, {voice}) => spoken.push([text, voice]),
  })});
  const {peer} = await mockConnection(t, {queue, config});
  peer.send(JSON.stringify({cmd: Command.INIT, data: {sdkVersion: '1.0.1'}}));
  peer.send(JSON.stringify(danmaku('안녕')));
  peer.send(JSON.stringify({cmd: Command.SUPER_CHAT, data: {authorName: '小明', content: 'こんにちは', price: 30}}));
  peer.send(JSON.stringify(danmaku('Bonjour tout le monde')));
  peer.send(JSON.stringify({cmd: Command.LIKE, data: {authorName: '小明'}}));
  await once(peer, 'message');
  await nextTurn();
  assert.deepEqual(spoken, [
    ['小明', '中文'], ['님의 메시지. 안녕', '한국어'],
    ['小明', '中文'], ['さんから30人民元のスーパーチャットです。こんにちは', '日本語'],
    ['小明说，Bonjour tout le monde', '中文'], ['小明点赞了直播间', '中文'],
  ]);
});

for (const [cmd, label, text] of [[Command.FOLLOW, '关注', '小明关注了直播间'], [Command.LIKE, '点赞', '小明点赞了直播间']]) {
  test(`acknowledges ${label} delivery to the host log after queuing speech`, {timeout: 5000}, async t => {
    const {peer, received} = await mockConnection(t);
    peer.send(JSON.stringify({cmd: Command.INIT, data: {sdkVersion: '1.0.1'}}));
    peer.send(JSON.stringify({cmd, data: {authorName: '小明'}, extra: {roomId: 123}}));
    const [raw] = await once(peer, 'message');
    const acknowledgement = JSON.parse(raw.toString());
    assert.equal(acknowledgement.cmd, 30);
    assert.equal(acknowledgement.data.msg, `${label}事件已接收并加入语音队列`);
    assert.deepEqual(received, [{text, author: '小明'}]);
  });
}

test('preserves the author for SC, gifts and memberships when queuing speech', {timeout: 5000}, async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {peer, received} = await mockConnection(t, {
    config: validateConfig({events: {paidGift: true, member: true}}),
  });
  peer.send(JSON.stringify({cmd: Command.INIT, data: {sdkVersion: '1.0.1'}}));
  peer.send(JSON.stringify({cmd: Command.SUPER_CHAT, data: {authorName: '小红', content: '加油', price: 30}}));
  peer.send(JSON.stringify({cmd: Command.GIFT, data: {authorName: '小绿', giftName: '礼物', totalCoin: 1000}}));
  peer.send(JSON.stringify({cmd: Command.MEMBER, data: {authorName: '小蓝', privilegeType: 3}}));
  await nextTurn();
  t.mock.timers.tick(2000);
  assert.deepEqual(received, [
    {text: '小红发送了30元的醒目留言，加油', author: '小红'},
    {text: '小蓝开通了舰长', author: '小蓝'},
    {text: '小绿赠送了1个礼物', author: '小绿'},
  ]);
});

test('totals each gift burst independently until the sender pauses', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {peer, client, received} = await mockConnection(t, {
    config: validateConfig({events: {paidGift: true}}),
  });
  peer.send(JSON.stringify({cmd: Command.INIT, data: {sdkVersion: '1.0.1'}}));
  function gift(num, overrides = {}, roomId = 123) {
    peer.send(JSON.stringify({cmd: Command.GIFT, extra: {roomId},
      data: {uid: '1', authorName: '小明', giftName: '辣条', totalCoin: 100, num, ...overrides}}));
  }
  gift(2);
  gift(4, {uid: '2'});
  gift(5, {giftName: '花'});
  gift(6, {}, 456);
  await nextTurn();
  t.mock.timers.tick(1500);
  gift(8);
  gift(99, {totalCoin: 0});
  await nextTurn();
  t.mock.timers.tick(1999);
  assert.deepEqual(received.map(item => item.text).sort(), [
    '小明赠送了4个辣条', '小明赠送了5个花', '小明赠送了6个辣条',
  ]);
  t.mock.timers.tick(1);
  assert.equal(received[3].text, '小明赠送了10个辣条');
  gift(1);
  await nextTurn();
  t.mock.timers.tick(2000);
  assert.equal(received[4].text, '小明赠送了1个辣条');
  gift(3);
  await nextTurn();
  await client.stop();
  t.mock.timers.tick(2000);
  assert.equal(received.length, 5);
});

test('switches gift modes live and thanks each individual gift in a multi-gift event', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  let config = validateConfig({events: {paidGift: true}});
  const spoken = [];
  const queue = new SpeechQueue({...config, speak: item => spoken.push(item.text), cancel: () => {}});
  const {peer} = await mockConnection(t, {getConfig: () => config, queue});
  peer.send(JSON.stringify({cmd: Command.INIT, data: {sdkVersion: '1.0.1'}}));
  function sendGift(num) {
    peer.send(JSON.stringify({cmd: Command.GIFT, data: {authorName: '小明', giftName: '辣条', num, totalCoin: 100}}));
  }
  sendGift(2);
  sendGift(3);
  await nextTurn();
  assert.deepEqual(spoken, []);
  config = validateConfig({...config, mergeGiftBursts: false});
  sendGift(1);
  await nextTurn();
  const thanks = '谢谢小明送的1个辣条';
  assert.deepEqual(spoken, Array(6).fill(thanks));
  sendGift(3);
  await nextTurn();
  assert.deepEqual(spoken.slice(6), [thanks, thanks, thanks]);
  config = validateConfig({...config, mergeGiftBursts: true});
  sendGift(3);
  sendGift(3);
  await nextTurn();
  assert.equal(spoken.length, 9);
  t.mock.timers.tick(2000);
  assert.deepEqual(spoken.slice(9), ['小明赠送了6个辣条']);
});

test('uses per-gift modes, templates and a sliding custom window in live speech and preview', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const config = validateConfig({mergeGiftBursts: false, giftModes: {'辣条': 'merged'},
    giftMergeWindowSeconds: 4, events: {freeGift: true}, users: {Alice: {spokenName: '小明', voice: '中文'}},
    giftTemplates: {merged: '谢谢{author}送来的{num}个{gift}', individual: '谢谢{author}的{gift}'}});
  const catalog = createVoiceCatalog([{name: '中文', languageCode: 'zh_CN'}]);
  const spoken = [];
  const speech = {config, catalog, say: (text, {voice}) => spoken.push([text, voice])};
  const queue = new SpeechQueue({...config, cancel: () => {}, speak: item => speakAnnouncement(item, speech)});
  const {peer} = await mockConnection(t, {config, queue});
  peer.send(JSON.stringify({cmd: Command.INIT, data: {sdkVersion: '1.0.1'}}));
  const send = (giftName, num) => peer.send(JSON.stringify({cmd: Command.GIFT, data: {authorName: 'Alice', giftName, num}}));
  send('辣条', 2);
  await nextTurn();
  t.mock.timers.tick(3000);
  send('辣条', 1);
  send('花', 3);
  await nextTurn();
  t.mock.timers.tick(3999);
  assert.deepEqual(spoken, Array(3).fill(['谢谢小明的花', '中文']));
  t.mock.timers.tick(1);
  assert.deepEqual(spoken[3], ['谢谢小明送来的3个辣条', '中文']);
  for (const [name, count] of [['花', 3], ['辣条', 1]]) {
    const preview = previewGift(config, name, 'Alice', '3');
    assert.equal(preview.repeatCount, count);
    await speakAnnouncement(preview, speech);
    assert.deepEqual(spoken.at(-1), spoken[name === '花' ? 0 : 3]);
  }
});

test('manual gift preview works before enabling live gift events and checks its inputs', () => {
  const config = validateConfig({giftModes: {'辣条': 'individual'}});
  assert.equal(previewGift(config, '辣条').repeatCount, 3);
  assert.equal(previewGift(config, '辣条').text, '谢谢小明送的1个辣条');
  for (const count of ['', '-1', '1.5', 'many']) {
    assert.throws(() => previewGift(config, '辣条', '小明', count), /--count/u);
  }
  assert.throws(() => previewGift(config, ' '), /不能为空/u);
});

test('terminates when INIT or server heartbeat is missing', {timeout: 5000}, async t => {
  const first = await mockConnection(t, {initTimeoutMs: 50});
  assert.match((await first.done).message, /BLC_INIT/u);
  const second = await mockConnection(t, {timeoutMs: 50});
  second.peer.send(JSON.stringify({cmd: Command.INIT, data: {sdkVersion: '1.0.1'}}));
  assert.match((await second.done).message, /心跳/u);
});

for (const cause of ['host close', 'heartbeat timeout']) {
  test(`resumes speech after ${cause} and discards the disconnected queue`, {timeout: 5000}, async t => {
    const {server, createSocket} = mockHost(t);
    const connected = once(server, 'connection');
    const config = validateConfig({});
    const firstSpeech = Promise.withResolvers();
    const resumed = Promise.withResolvers();
    const playback = Promise.withResolvers();
    const spoken = [];
    const client = maintainPluginConnection({port: 12450, token: 'test-token', config, createSocket,
      timeoutMs: 100, retryDelayMs: 1, log: () => {}, onStop: () => {},
      createQueue: () => new SpeechQueue({...config, cancel: playback.resolve, speak: ({text}) => {
        spoken.push(text);
        if (spoken.length === 1) {
          firstSpeech.resolve();
          return playback.promise;
        }
        resumed.resolve();
      }}),
    });
    t.after(() => client.stop());
    const init = JSON.stringify({cmd: Command.INIT, data: {sdkVersion: '1.0.1'}});
    const [first] = await connected;
    const reconnected = once(server, 'connection');
    first.send(init);
    first.send(JSON.stringify(danmaku('休眠前')));
    first.send(JSON.stringify(danmaku('旧消息')));
    await firstSpeech.promise;
    if (cause === 'host close') first.close();
    const [second, request] = await reconnected;
    assert.equal(request.headers.authorization, 'Bearer test-token');
    second.send(JSON.stringify(danmaku('初始化前')));
    second.send(init);
    second.send(JSON.stringify(danmaku('唤醒后')));
    await resumed.promise;
    assert.deepEqual(spoken, ['小明说，休眠前', '小明说，唤醒后']);
  });
}

test('stops retrying when the host revokes the plugin token', {timeout: 5000}, async t => {
  const statuses = [503, 403];
  const {createSocket} = mockHost(t, {verifyClient: (_info, accept) => accept(false, statuses.shift())});
  const done = Promise.withResolvers();
  const client = maintainPluginConnection({port: 12450, token: 'test-token', createSocket,
    createQueue: () => ({stop() {}}), retryDelayMs: 1, log: () => {}, onStop: done.resolve,
  });
  t.after(() => client.stop());
  assert.match((await done.promise).message, /HTTP 403/u);
  assert.deepEqual(statuses, []);
});

test('exits after eight unsuccessful retries while the host is unavailable', {timeout: 5000}, async t => {
  let attempts = 0;
  const {createSocket} = mockHost(t, {verifyClient: (_info, accept) => {
    attempts++;
    accept(false, 503);
  }});
  const done = Promise.withResolvers();
  const client = maintainPluginConnection({port: 12450, token: 'test-token', createSocket,
    createQueue: () => ({stop() {}}), retryDelayMs: 0, log: () => {}, onStop: done.resolve,
  });
  t.after(() => client.stop());
  assert.match((await done.promise).message, /HTTP 503/u);
  assert.equal(attempts, 9);
});

test('queues entries with the author voice and observes updated event switches and room filters', {timeout: 5000}, async t => {
  let config = validateConfig({});
  const {peer, received} = await mockConnection(t, {getConfig: () => config});
  peer.send(JSON.stringify({cmd: Command.INIT, data: {sdkVersion: '1.0.1'}}));
  const event = {cmd: Command.ENTER, data: {authorName: '小明'}, extra: {roomId: 123}};
  peer.send(JSON.stringify(event));
  const [raw] = await once(peer, 'message');
  assert.equal(JSON.parse(raw.toString()).data.msg, '进场事件已接收并加入语音队列');
  config = validateConfig({events: {enter: false}, roomIds: [123]});
  peer.send(JSON.stringify({...event, extra: {roomId: 456}}));
  peer.send(JSON.stringify(event));
  const like = {...event, cmd: Command.LIKE};
  peer.send(JSON.stringify({...like, extra: {roomId: 456}}));
  peer.send(JSON.stringify(like));
  await once(peer, 'message');
  assert.deepEqual(received, [
    {text: '小明进入了直播间', author: '小明'},
    {text: '小明点赞了直播间', author: '小明'},
  ]);
});
