import example from '../config.example.json' with {type: 'json'};
import {playOnlineAudio, runPlayback} from './playback.js';
import {providers} from './providers.js';
import {LocalizedError} from './localized-error.js';

export const defaultFishVoice = 'fish:default';
export const isFishVoice = voice => voice?.startsWith('fish:');
export const isFishModelId = id => /^[a-fA-F0-9]{32}$/u.test(id);

export function fishVoice(voice, displayName) {
  if (voice !== defaultFishVoice && (!isFishVoice(voice) || !isFishModelId(voice.slice(5)))) {
    throw new LocalizedError('Use fish:default or fish: followed by a 32-digit Model ID.', 'Fish Audio 音色必须是 fish:default 或 fish: 加上 32 位音色 ID');
  }
  return {
    name: voice, identifier: voice, engine: 'fish',
    displayName: displayName || (voice === defaultFishVoice ? 'Fish Audio S3 Pro Free' : `Fish Audio · ${voice.slice(5)}`),
  };
}

const [apiKeyName] = providers.fish.env;
const apiOrigin = 'https://api.fish.audio';
function apiKey() {
  const key = process.env[apiKeyName]?.trim();
  if (!key) throw new LocalizedError(`Set the ${apiKeyName} environment variable for Fish Audio.`, `Fish Audio 缺少环境变量 ${apiKeyName}`);
  return key;
}

export async function lookupFishModel(id, signal) {
  if (typeof id !== 'string' || !isFishModelId(id)) {
    throw new LocalizedError('Enter a 32-digit hexadecimal Model ID.', '请输入 32 位十六进制 Model ID');
  }
  const deadline = AbortSignal.timeout(8000);
  const response = await fetch(`${apiOrigin}/model/${id.toLowerCase()}`, {
    headers: {Authorization: `Bearer ${apiKey()}`},
    redirect: 'error',
    signal: signal ? AbortSignal.any([deadline, signal]) : deadline,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new LocalizedError(`Couldn’t get the Fish Audio voice name (HTTP ${response.status}).`, `Fish Audio 音色名称读取失败（HTTP ${response.status}）`);
  }
  const {title} = await response.json();
  if (typeof title !== 'string' || !title.trim()) {
    throw new LocalizedError('Fish Audio did not return a voice name.', 'Fish Audio 未返回音色名称');
  }
  return title.trim();
}

export async function synthesizeFishAudio(text, options, signal, platform = process.platform) {
  const timeoutSeconds = options.timeoutSeconds ?? example.fishAudioTimeoutSeconds;
  const deadline = AbortSignal.timeout(timeoutSeconds * 1000);
  try {
    return await synthesize(text, options, platform === 'win32', AbortSignal.any([signal, deadline]));
  } catch (error) {
    if (error.name === 'TimeoutError') {
      throw new LocalizedError(`Fish Audio synthesis timed out after ${timeoutSeconds} s.`,
        `Fish Audio 合成超时（${timeoutSeconds} 秒）`, {cause: error});
    }
    throw error;
  }
}

async function synthesize(text, {voice, rate, volume}, windows, signal) {
  const key = apiKey();
  fishVoice(voice);
  const prosody = {};
  if (rate !== undefined) {
    const speed = windows ? 2 ** (rate / 10) : rate / 175;
    prosody.speed = Math.min(2, Math.max(0.5, speed));
  }
  if (windows && volume !== undefined) prosody.volume = 20 * Math.log10(volume / 100);
  const response = await fetch(`${apiOrigin}/v1/tts`, {
    method: 'POST',
    redirect: 'error',
    headers: {Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', model: 's3-pro-free'},
    body: JSON.stringify({
      text,
      reference_id: voice === defaultFishVoice ? undefined : voice.slice(5).toLowerCase(),
      format: windows ? 'pcm' : 'mp3',
      sample_rate: windows ? 44100 : undefined,
      prosody: Object.keys(prosody).length ? prosody : undefined,
    }),
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel();
    const details = {
      400: ['Check the voice ID and speech settings.', '请检查音色 ID 和播报设置'],
      401: [`Check ${apiKeyName}.`, `请检查 ${apiKeyName}`],
      402: ['The free model is currently unavailable.', '免费模型当前不可用'],
      429: ['Too many requests.', '请求过于频繁'],
    };
    const [english, chinese] = details[response.status] ?? [];
    throw new LocalizedError(`Fish Audio request failed (HTTP ${response.status}).${english ? ` ${english}` : ''}`,
      `Fish Audio 请求失败（HTTP ${response.status}）${chinese ? `：${chinese}` : ''}`);
  }
  const audio = Buffer.from(await response.arrayBuffer());
  if (!audio.length) throw new LocalizedError('Fish Audio returned empty audio.', 'Fish Audio 返回了空音频');
  return windows ? wavFromPcm(audio) : audio;
}

function wavFromPcm(audio) {
  if (audio.length % 2 !== 0) throw new LocalizedError('Fish Audio returned incomplete PCM audio.', 'Fish Audio 返回了不完整的 PCM 音频');
  // Fish Audio returns signed 16-bit, 44.1 kHz mono samples.
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + audio.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(44100, 24);
  header.writeUInt32LE(88200, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(audio.length, 40);
  return Buffer.concat([header, audio]);
}

export function speakFishAudio(text, options, requestSignal) {
  return runPlayback(async playbackSignal => {
    if (process.platform === 'win32' ? options.volume === 0 : options.playbackGain === 0) return;
    const signal = requestSignal ? AbortSignal.any([playbackSignal, requestSignal]) : playbackSignal;
    const audio = await synthesizeFishAudio(text, options, signal);
    signal.throwIfAborted();
    await playOnlineAudio(audio, {source: 'fish', audioDevice: options.audioDevice, gain: options.playbackGain ?? 1, signal});
  });
}
