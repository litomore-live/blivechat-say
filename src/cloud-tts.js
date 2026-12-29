import {createHash, createHmac, randomUUID} from 'node:crypto';
import WebSocket from 'ws';
import example from '../config.example.json' with {type: 'json'};
import {LocalizedError} from './localized-error.js';
import {cloudSource, missingCredentials, providers, validCloudVoice} from './providers.js';

const base64 = data => Buffer.from(data, 'base64');
const json = {'Content-Type': 'application/json'};

function failed(code) {
  // Never echo request URLs, credentials or provider error bodies into history.
  const suffix = /^[\w.-]{1,64}$/u.test(String(code ?? '')) ? ' (' + code + ')' : '';
  throw new LocalizedError('Speech synthesis failed' + suffix + '. Check credentials, voice and quota.',
    '语音合成失败' + suffix + '，请检查凭据、音色和额度。');
}

async function mp3(response) {
  const type = response.headers.get('content-type') ?? '';
  if (!/^(audio\/|application\/octet-stream)/i.test(type)) failed();
  return Buffer.from(await response.arrayBuffer());
}

async function google({post, keys: [key], voice, text}) {
  const response = await post('https://texttospeech.googleapis.com/v1/text:synthesize', {'x-goog-api-key': key}, {
    input: {text}, voice: {languageCode: voice.split('-').slice(0, 2).join('-'), name: voice},
    audioConfig: {audioEncoding: 'MP3'},
  });
  return base64((await response.json()).audioContent);
}

async function azure({post, keys: [key, region], voice, text}) {
  if (!/^[a-z0-9]+$/u.test(region)) failed('AZURE_SPEECH_REGION');
  const lang = voice.split('-').slice(0, 2).join('-');
  const escaped = text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return mp3(await post(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    'Ocp-Apim-Subscription-Key': key, 'Content-Type': 'application/ssml+xml',
    'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'blivechat-say',
  }, `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${lang}"><voice name="${voice}">${escaped}</voice></speak>`));
}

async function elevenlabs({post, keys: [key], voice, text}) {
  return mp3(await post('https://api.elevenlabs.io/v1/text-to-speech/' + voice,
    {'xi-api-key': key, Accept: 'audio/mpeg'}, {text, model_id: 'eleven_flash_v2_5'}));
}

async function minimax({post, keys: [key], voice, text}) {
  const response = await post('https://api.minimax.cn/v1/t2a_v2', {Authorization: 'Bearer ' + key}, {
    model: 'speech-2.8-turbo', text, stream: false, voice_setting: {voice_id: voice}, audio_setting: {format: 'mp3'},
  });
  const {base_resp, data} = await response.json();
  if (base_resp?.status_code !== 0) failed(base_resp?.status_code);
  return Buffer.from(data.audio, 'hex');
}

async function mimo({post, keys: [key], voice, text}) {
  const response = await post('https://api.xiaomimimo.com/v1/chat/completions', {'api-key': key}, {
    model: providers.mimo.model, stream: false, audio: {format: 'mp3', voice},
    messages: [{role: 'assistant', content: text}],
  });
  const {choices} = await response.json();
  const data = choices?.[0]?.message?.audio?.data;
  if (typeof data !== 'string' || !data) failed('MissingAudio');
  return base64(data);
}

async function aliyun({post, keys: [appkey, token], voice, text}) {
  return mp3(await post('https://nls-gateway-cn-shanghai.aliyuncs.com/stream/v1/tts', {},
    {appkey, token, voice, text, format: 'mp3', sample_rate: 16000}));
}

async function volc({post, keys: [key], voice, text}) {
  const response = await post('https://openspeech.bytedance.com/api/v3/tts/unidirectional/sse', {
    'X-Api-Key': key, 'X-Api-Resource-Id': 'seed-tts-2.0', 'X-Api-Request-Id': randomUUID(),
  }, {user: {uid: 'blivechat-say'}, req_params: {text, speaker: voice, audio_params: {format: 'mp3', sample_rate: 24000}}});
  const chunks = [];
  for (const line of (await response.text()).split(/\r?\n/u)) {
    if (!line.startsWith('data:')) continue;
    const {code, data} = JSON.parse(line.slice(5));
    if (code === 20000000) return Buffer.concat(chunks);
    if (code !== 0) failed(code);
    if (data) chunks.push(base64(data));
  }
  failed('IncompleteStream');
}

// Tencent Cloud TC3-HMAC-SHA256 signs exactly the bytes passed to fetch.
async function tencent({post, keys: [id, secret], voice, text}) {
  const host = 'tts.tencentcloudapi.com';
  const body = JSON.stringify({Text: text, SessionId: randomUUID(), VoiceType: Number(voice), Codec: 'mp3'});
  const timestamp = Math.floor(Date.now() / 1000);
  const date = new Date(timestamp * 1000).toISOString().slice(0, 10);
  const hash = value => createHash('sha256').update(value).digest('hex');
  const sign = (key, value) => createHmac('sha256', key).update(value).digest();
  const signed = 'content-type;host';
  const canonical = ['POST', '/', '', 'content-type:application/json', 'host:' + host, '', signed, hash(body)].join('\n');
  const scope = date + '/tts/tc3_request';
  const algorithm = 'TC3-HMAC-SHA256';
  const key = sign(sign(sign('TC3' + secret, date), 'tts'), 'tc3_request');
  const signature = sign(key, [algorithm, timestamp, scope, hash(canonical)].join('\n')).toString('hex');
  const response = await post('https://' + host + '/', {
    Authorization: `${algorithm} Credential=${id}/${scope}, SignedHeaders=${signed}, Signature=${signature}`,
    'X-TC-Action': 'TextToVoice', 'X-TC-Version': '2019-08-23', 'X-TC-Timestamp': String(timestamp),
  }, body);
  const {Response: result} = await response.json();
  if (result.Error) failed(result.Error.Code);
  return base64(result.Audio);
}

function xfyun({keys: [app_id, password], voice, text, signal, Socket}) {
  return new Promise((resolve, reject) => {
    const socket = new Socket('wss://tts-api.xfyun.cn/v2/tts', {headers: {'x-api-key': password}});
    const chunks = [];
    const abort = () => { reject(signal.reason); socket.terminate(); };
    signal.addEventListener('abort', abort, {once: true});
    socket.on('error', reject);
    socket.once('close', () => {
      signal.removeEventListener('abort', abort);
      reject(new Error('Incomplete stream'));
    });
    socket.once('open', () => socket.send(JSON.stringify({
      common: {app_id}, business: {aue: 'lame', sfl: 1, auf: 'audio/L16;rate=16000', vcn: voice, tte: 'UTF8'},
      data: {status: 2, text: Buffer.from(text).toString('base64')},
    })));
    socket.on('message', message => {
      try {
        const {code, data} = JSON.parse(message.toString());
        if (code !== 0) failed(code);
        if (data.audio) chunks.push(base64(data.audio));
        if (data.status !== 2) return;
        resolve(Buffer.concat(chunks));
      } catch (error) {
        reject(error);
      }
      socket.close();
    });
  });
}

const adapters = {google, azure, elevenlabs, minimax, mimo, aliyun, volc, tencent, xfyun};

export async function synthesizeCloud(text, {voice, timeoutSeconds}, parent, {env = process.env, request = fetch, Socket = WebSocket} = {}) {
  if (!validCloudVoice(voice)) failed('UnknownVoice');
  const id = cloudSource(voice);
  const provider = providers[id];
  const key = voice.slice(id.length + 1);
  const missing = missingCredentials(id, env);
  if (missing.length) throw new LocalizedError('Set ' + missing.join(', '), '请设置环境变量 ' + missing.join('、'));
  const seconds = timeoutSeconds ?? example.providerTimeoutSeconds[id];
  const signal = AbortSignal.any([parent, AbortSignal.timeout(seconds * 1000)]);
  signal.throwIfAborted();
  async function post(url, headers, body) {
    const response = await request(url, {
      method: 'POST', redirect: 'error', signal, headers: {...json, ...headers},
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    if (!response.ok) {
      await response.body?.cancel();
      failed('HTTP-' + response.status);
    }
    return response;
  }
  try {
    const audio = await adapters[id]({text, voice: key, keys: provider.env.map(name => env[name].trim()), post, signal, Socket});
    signal.throwIfAborted();
    if (!audio.length) failed('EmptyAudio');
    return audio;
  } catch (error) {
    parent.throwIfAborted();
    if (signal.aborted) {
      throw new LocalizedError(`${provider.name} timed out after ${seconds} seconds.`, `${provider.name} 合成超时（${seconds} 秒）`);
    }
    if (error instanceof LocalizedError) {
      throw new LocalizedError(provider.name + ' · ' + error.english, provider.name + ' · ' + error.message);
    }
    throw new LocalizedError(provider.name + ' connection or audio error.', provider.name + ' 连接异常或音频格式错误');
  }
}
