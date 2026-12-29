import assert from 'node:assert/strict';
import {once} from 'node:events';
import http from 'node:http';
import {Duplex, PassThrough} from 'node:stream';
import {setImmediate as nextTurn} from 'node:timers/promises';
import test from 'node:test';
import WebSocket, {WebSocketServer} from 'ws';
import {validateConfig, speechOptions} from '../src/config.js';
import {Command, cleanText, formatMessage} from '../src/messages.js';
import {SpeechQueue} from '../src/queue.js';
import {connectPlugin, maintainPluginConnection} from '../src/client.js';
import {speakAnnouncement} from '../src/speech.js';
import {createVoiceCatalog} from '../src/voice-selection.js';
import {fishVoice} from '../src/fish-audio.js';

const formattedText = (message, config) => formatMessage(message, config)?.text ?? null;

test('sends a mixed-language announcement in one request to the free Fish Audio model', async t => {
  const keyName = 'FISH_AUDIO_S3_PRO_FREE_API_KEY';
  const previous = process.env[keyName];
  process.env[keyName] = 'test-fish-audio-key';
  t.after(() => {
    if (previous === undefined) delete process.env[keyName];
    else process.env[keyName] = previous;
  });
  const referenceId = '0123456789abcdef0123456789abcdef';
  const voice = `fish:${referenceId}`;
  const config = validateConfig({default: {voice: '中文', playbackGains: {fish: 0.5}}, users: {小明: {voice}}});
  const catalog = createVoiceCatalog([
    fishVoice(voice), {name: '中文', languageCode: 'zh_CN'}, {name: '日本語', languageCode: 'ja_JP'},
  ]);
  const request = t.mock.method(globalThis, 'fetch', async (url, {headers, body}) => {
    assert.equal(url, 'https://api.fish.audio/v1/tts');
    assert.equal(headers.model, 's3-pro-free');
    assert.equal(headers.Authorization, 'Bearer test-fish-audio-key');
    const request = JSON.parse(body);
    assert.equal(request.reference_id, referenceId);
    assert.equal(request.text, '小明さんが言いました。こんにちは');
    assert.equal(request.prosody?.volume, undefined);
    return new Response(null, {status: 429});
  });
  const say = () => assert.fail('Fish Audio announcements should use the online synthesizer');
  await assert.rejects(speakAnnouncement(formatMessage(danmaku('こんにちは'), config), {
    config, catalog, say, saySegments: say,
  }), /HTTP 429/u);
  assert.equal(request.mock.callCount(), 1);
});

test('disabled Fish uses the exact global voice, including explicit overrides and mixed announcements', async () => {
  const catalog = createVoiceCatalog([{name: 'local', languageCode: 'zh_CN'}, {name: 'English', languageCode: 'en_US'}]);
  for (const [voice, expected] of [['local', 'local'], ['edge:en', 'edge:en'], ['fish:default', undefined], ['', undefined]]) {
    const config = validateConfig({fishAudioEnabled: false, default: {voice, playbackGains: {fish: 0}},
      users: {Alice: {voice: 'fish:default'}, Bob: {voice: 'English'}}});
    const calls = [];
    const context = {config, catalog, say: (text, options) => calls.push([text, options.voice]),
      sayFish: () => assert.fail('Disabled Fish must not be called')};
    await speakAnnouncement({author: 'Alice', text: '名字 hello', prefixPart: {text: '名字', language: 'zh'}, language: 'en'}, context);
    await speakAnnouncement({author: 'Bob', text: 'override', voice: 'fish:default'}, context);
    await speakAnnouncement({author: 'Bob', text: 'hello', language: 'en'}, context);
    assert.deepEqual(calls, [['名字 hello', expected], ['override', expected], ['hello', 'English']]);
  }
});

test('uses the final voice source to choose its macOS playback gain', async t => {
  const edgeVoice = 'edge:zh-CN-XiaoxiaoNeural';
  const config = validateConfig({
    default: {voice: '中文', audioDevice: 'test device', playbackGains: {native: 0.5, edge: 1.5, fish: 0}},
    users: {Alice: {voice: edgeVoice}, Bob: {voice: 'fish:default'}},
  }, 'darwin');
  const stopBeforePlayback = new Error('stop before audio playback');
  for (const [author, voice, extension] of [['Tim', '中文', '.caf'], ['Alice', edgeVoice, '.mp3']]) {
    const say = async (text, options) => {
      assert.equal(text, 'hello');
      assert.equal(options.voice, voice);
      assert.ok(options.outputFile.endsWith(extension));
      assert.equal(options.audioDevice, undefined);
      throw stopBeforePlayback;
    };
    await assert.rejects(speakAnnouncement({text: 'hello', author}, {config, say, platform: 'darwin'}), stopBeforePlayback);
  }
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Muted Fish Audio should skip synthesis'));
  await speakAnnouncement({text: 'hello', author: 'Bob'}, {
    config, platform: 'darwin', say: () => assert.fail('Muted Fish Audio should skip synthesis'),
  });
  assert.equal(fetch.mock.callCount(), 0);
});

test('combines each viewer’s gain with the final macOS source for both parts and after voice changes', async () => {
  const config = validateConfig({
    default: {voice: '中文', playbackGains: {native: 0.75, edge: 1.5, fish: 0.5}},
    users: {Alice: {playbackGain: 2}},
  }, 'darwin');
  const calls = [];
  const playback = {
    config, platform: 'darwin',
    say: (text, {voice, outputFile}) => calls.push([text, voice, Boolean(outputFile)]),
    saySegments: () => assert.fail('Different gains require separate playback'),
    playAudio: (file, {gain}) => calls.push(gain),
    sayFish: (text, {voice, playbackGain}) => calls.push([text, voice, playbackGain]),
  };
  await speakAnnouncement({text: 'Alice hello', author: 'Alice', voice: 'edge:en', prefixPart: {text: 'Alice'}}, playback);
  for (const author of ['Alice', 'Bob']) {
    await speakAnnouncement({text: 'Hi', author, voice: 'fish:default'}, playback);
  }
  assert.deepEqual(calls, [
    ['Alice', '中文', true], 1.5, ['hello', 'edge:en', true], 3,
    ['Hi', 'fish:default', 1], ['Hi', 'fish:default', 0.5],
  ]);
});

test('zero viewer gain skips all synthesis including segmented and online speech', async () => {
  const config = validateConfig({users: {Alice: {playbackGain: 0}}});
  const fail = () => assert.fail('Muted viewer should skip synthesis');
  for (const platform of ['darwin', 'win32']) {
    for (const voice of ['中文', 'edge:en', 'fish:default']) {
      await speakAnnouncement({text: 'Alice hello', author: 'Alice', voice, prefixPart: {text: 'Alice'}},
        {config, platform, say: fail, sayFish: fail, saySegments: fail});
    }
  }
});

test('scales Windows volume for all sources and keeps it within the backend range', async () => {
  const calls = [];
  const say = (text, {voice, volume}) => calls.push([voice, volume]);
  for (const [volume, playbackGain, expected] of [[null, 0.5, 50], [45, 1.5, 68], [75, 2, 100]]) {
    const config = validateConfig({default: {voice: '中文', volume}, users: {Alice: {playbackGain}}}, 'win32');
    const playback = {config, platform: 'win32', say, sayFish: say};
    await speakAnnouncement({text: 'Alice hello', author: 'Alice', voice: 'edge:en', prefixPart: {text: 'Alice'}}, playback);
    await speakAnnouncement({text: 'Hi', author: 'Alice', voice: 'fish:default'}, playback);
    assert.deepEqual(calls.splice(0), [['中文', expected], ['edge:en', expected], ['fish:default', expected]]);
  }
});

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
  [Command.LIKE, 'like', '小明点赞了直播间'], [Command.SHARE, 'share', '小明分享了直播间']]) {
  test(`announces ${template} events and honors event, room and plugin filters`, () => {
    const event = {cmd, data: {authorName: '小明'}, extra: {roomId: 123}};
    const events = {[template]: true};
    const enabled = validateConfig({events});
    assert.equal(formattedText(event, validateConfig({})), cmd === Command.SHARE ? null : text);
    assert.equal(formattedText(event, enabled), text);
    assert.equal(formattedText(event, validateConfig({events: {[template]: false}})), null);
    assert.equal(formattedText(event, validateConfig({events, roomIds: [456]})), null);
    assert.equal(formattedText({...event, extra: {isFromPlugin: true}}, enabled), null);
    for (const authorName of ['', '  ', null, 1]) {
      assert.equal(formattedText({...event, data: {authorName}}, enabled), null);
    }
  });
}

test('localizes share announcements using the viewer name', () => {
  const config = validateConfig({events: {share: true}});
  for (const [authorName, text] of [
    ['Alice', 'Alice shared the stream'],
    ['さくら', 'さくらさんが配信をシェアしました'],
    ['민수', '민수 님이 방송을 공유했습니다'],
  ]) {
    assert.equal(formattedText({cmd: Command.SHARE, data: {authorName}}, config), text);
  }
});

test('skips every announcement from exact names in ignoredUsers', () => {
  const config = validateConfig({ignoredUsers: ['小明', '小红'], events: {share: true, paidGift: true, freeGift: true, member: true}});
  const authorName = '小红';
  for (const message of [
    danmaku(),
    ...[Command.ENTER, Command.FOLLOW, Command.LIKE, Command.SHARE].map(cmd => ({cmd, data: {authorName}})),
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
  const failures = [];
  const queue = new SpeechQueue({maxQueueSize: 5, maxAgeSeconds: 1, now: () => now, cancel: async () => {},
    onError: (error, item) => failures.push([error.english, item.text]),
    speak: async ({text}) => { spoken.push(text); await new Promise(resolve => { release = resolve; }); },
  });
  queue.enqueue({text: 'first'});
  queue.enqueue({text: 'expired'});
  now = 2000;
  release();
  await nextTurn();
  assert.deepEqual(spoken, ['first']);
  assert.deepEqual(failures, [['Queue wait exceeded 1 s.', 'expired']]);
  await queue.stop();
});

test('skips the introduction for selected viewers even on their first chat or after another speaker', async () => {
  const config = validateConfig({default: {voice: 'Meijia'}, users: {
    小明: {chatBodyOnly: true, spokenName: '明明', voice: 'English', replacements: {GG: 'Hello'}},
    小红: {chatBodyOnly: false},
  }});
  const catalog = createVoiceCatalog([
    {name: 'Meijia', languageCode: 'zh_TW'}, {name: 'English', culture: 'en-US'}, {name: 'Majed', languageCode: 'ar_001'},
  ]);
  const spoken = [];
  const queue = new SpeechQueue({...config, speak: item => speakAnnouncement(item, {
    config, catalog, say: (text, {voice}) => spoken.push([text, voice]),
  })});
  const other = danmaku('你好');
  other.data[2] = '小红';
  for (const message of [danmaku('GG'), danmaku('GG'), other, danmaku('الله أكبر'),
    {cmd: Command.SUPER_CHAT, data: {authorName: '小明', price: 30, content: '你好'}},
    {cmd: Command.ENTER, data: {authorName: '小明'}}]) {
    queue.enqueue(formatMessage(message, config));
  }
  await nextTurn();
  assert.deepEqual(spoken, [
    ['Hello', 'English'], ['小红说，你好', 'Meijia'], ['الله أكبر', 'Majed'],
    ['明明发送了30元的醒目留言，你好', 'Meijia'], ['明明进入了直播间', 'Meijia'],
  ]);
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

test('handles viewer voice commands in chat order and announces only saved changes', {timeout: 5000}, async t => {
  const voice = 'Siri Voice 2 (zh-CN)';
  const config = validateConfig({default: {replacements: {Siri: '替换'}},
    users: {'小明': {spokenName: '明明'}}, ignoredUsers: ['忽略'], roomIds: [123]});
  const start = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const calls = [];
  const queued = [];
  const {peer} = await mockConnection(t, {config,
    queue: {enqueue: announcement => queued.push(announcement), stop() {}},
    resolveVoice: name => name === 'siri 2 普通话' ? voice : name,
    setUserVoice: async (author, id) => {
      calls.push([author, id]);
      if (id !== voice) throw new Error('无效的音色');
      start.resolve();
      await finish.promise;
      return 'Siri 2 普通话';
    },
  });
  const send = message => peer.send(JSON.stringify(message));
  const chat = text => danmaku(text, {roomId: 123});
  send({cmd: Command.INIT, data: {sdkVersion: '1.0.1'}});
  send(danmaku('/voice ignored', {roomId: 456}));
  send(danmaku('/voice ignored', {roomId: 123, isFromPlugin: true}));
  for (const author of [undefined, '', '忽略']) {
    const ignored = chat('/voice ignored');
    ignored.data[2] = author;
    send(ignored);
  }
  send(chat('/voice'));
  send(chat('/voice missing'));
  send(chat('  /voice   siri 2 普通话  '));
  send(chat('你好'));
  send({cmd: Command.LIKE, data: {authorName: '小明'}, extra: {roomId: 123}});
  await start.promise;
  assert.deepEqual(queued, []);
  assert.deepEqual(calls, [['小明', 'missing'], ['小明', voice]]);
  finish.resolve();
  await once(peer, 'message');
  assert.deepEqual(queued.map(item => item.text), ['明明换成了Siri 2 普通话的声音', '明明说，你好', '明明点赞了直播间']);
  assert.equal(queued[0].voice, voice);
  assert.equal(formatMessage(chat('/voiceover'), config).chat.body, '/voiceover');
  assert.equal(formatMessage(chat('/voice ' + voice), validateConfig({events: {text: false}})), null);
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

for (const [cmd, label, text] of [[Command.FOLLOW, '关注', '小明关注了直播间'], [Command.LIKE, '点赞', '小明点赞了直播间'],
  [Command.SHARE, '分享', '小明分享了直播间']]) {
  test(`acknowledges ${label} delivery to the host log after queuing speech`, {timeout: 5000}, async t => {
    const {peer, received} = await mockConnection(t, {config: validateConfig({events: {share: true}})});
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
  const {peer, received} = await mockConnection(t, {
    heartbeatMs: 20,
    config: validateConfig({events: {paidGift: true, member: true}}),
  });
  peer.send(JSON.stringify({cmd: Command.INIT, data: {sdkVersion: '1.0.1'}}));
  peer.send(JSON.stringify({cmd: Command.SUPER_CHAT, data: {authorName: '小红', content: '加油', price: 30}}));
  peer.send(JSON.stringify({cmd: Command.GIFT, data: {authorName: '小绿', giftName: '礼物', totalCoin: 1000}}));
  peer.send(JSON.stringify({cmd: Command.MEMBER, data: {authorName: '小蓝', privilegeType: 3}}));
  await once(peer, 'message');
  assert.deepEqual(received, [
    {text: '小红发送了30元的醒目留言，加油', author: '小红'},
    {text: '小绿赠送了1个礼物', author: '小绿'},
    {text: '小蓝开通了舰长', author: '小蓝'},
  ]);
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

test('only the configured room owner can target a viewer by exact or quoted name', () => {
  const config = validateConfig({ownerRoomId: 123});
  const message = danmaku('/voice @"User Name" Siri 2 粤语', {roomId: 123});
  for (const role of [0, 1, 2, '3']) {
    message.data[3] = role;
    assert.equal(formatMessage(message, config), null);
  }
  message.data[3] = 3;
  assert.equal(formatMessage(message, validateConfig({})), null);
  assert.equal(formatMessage({...message, extra: {roomId: 456}}, config), null);
  assert.equal(formatMessage({...message, extra: {roomId: 123, isFromPlugin: true}}, config), null);
  assert.deepEqual(formatMessage(message, config), {author: 'User Name', voiceRequest: 'Siri 2 粤语', ownerRoomId: 123});
  message.data[4] = '/voice @小明 彬彬';
  assert.deepEqual(formatMessage(message, config), {author: '小明', voiceRequest: '彬彬', ownerRoomId: 123});
  for (const malformed of ['/voice @小明', '/voice @"小 明 彬彬', '/voice @"" 彬彬']) {
    message.data[4] = malformed;
    assert.equal(formatMessage(message, config), null);
  }
});

test('records incoming chat after initialization even when speech is disabled', {timeout: 5000}, async t => {
  const records = [];
  const logged = Promise.withResolvers();
  const {peer, received} = await mockConnection(t, {
    config: validateConfig({events: {text: false}}),
    history: {
      system: code => records.push(code),
      message(message, config) {
        records.push([message.data[4], config.events.text]);
        if (records.length === 3) logged.resolve();
      },
    },
  });
  peer.send(JSON.stringify(danmaku('before init')));
  peer.send(JSON.stringify({cmd: Command.INIT, data: {sdkVersion: '1.0.1'}}));
  peer.send(JSON.stringify(danmaku('你好')));
  peer.send(JSON.stringify(danmaku('你好')));
  await logged.promise;
  await nextTurn();
  assert.deepEqual(records, ['connected', ['你好', false], ['你好', false]]);
  assert.deepEqual(received, []);
});
