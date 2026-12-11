import {writeFile} from 'node:fs/promises';
import {playMacAudio, runPlayback, runPlayer, withAudioFile} from './playback.js';

export const defaultFishVoice = 'fish:default';
export const isFishVoice = voice => voice?.startsWith('fish:');
export const isFishModelId = id => /^[a-fA-F0-9]{32}$/u.test(id);

export function fishVoice(voice, displayName) {
  if (voice !== defaultFishVoice && (!isFishVoice(voice) || !isFishModelId(voice.slice(5)))) {
    throw new Error('Fish Audio 音色必须是 fish:default 或 fish: 加上 32 位音色 ID');
  }
  return {
    name: voice, identifier: voice, engine: 'fish',
    displayName: displayName || (voice === defaultFishVoice ? 'Fish Audio S3 Pro Free' : `Fish Audio · ${voice.slice(5)}`),
  };
}

const apiKeyName = 'FISH_AUDIO_S3_PRO_FREE_API_KEY';
const apiOrigin = 'https://api.fish.audio';
const windowsPlayer = `
$ErrorActionPreference = 'Stop'
$player = [System.Media.SoundPlayer]::new($env:BLIVECHAT_SAY_AUDIO_FILE)
try { $player.PlaySync() } finally { $player.Dispose() }
`;

function apiKey() {
  const key = process.env[apiKeyName]?.trim();
  if (!key) throw new Error(`Fish Audio 缺少环境变量 ${apiKeyName}`);
  return key;
}

export async function lookupFishModel(id) {
  if (typeof id !== 'string' || !isFishModelId(id)) throw new Error('请输入 32 位十六进制 Model ID');
  const response = await fetch(`${apiOrigin}/model/${id.toLowerCase()}`, {
    headers: {Authorization: `Bearer ${apiKey()}`},
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Fish Audio 音色名称读取失败（HTTP ${response.status}）`);
  }
  const {title} = await response.json();
  if (typeof title !== 'string' || !title.trim()) throw new Error('Fish Audio 未返回音色名称');
  return title.trim();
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
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  });
  if (!response.ok) {
    await response.body?.cancel();
    const details = {
      400: '请检查音色 ID 和播报设置',
      401: `请检查 ${apiKeyName}`,
      402: '免费模型当前不可用',
      429: '请求过于频繁',
    };
    const detail = details[response.status];
    throw new Error(`Fish Audio 请求失败（HTTP ${response.status}）${detail ? `：${detail}` : ''}`);
  }
  const audio = Buffer.from(await response.arrayBuffer());
  if (!audio.length) throw new Error('Fish Audio 返回了空音频');
  return windows ? wavFromPcm(audio) : audio;
}

function wavFromPcm(audio) {
  if (audio.length % 2 !== 0) throw new Error('Fish Audio 返回了不完整的 PCM 音频');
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

async function speak(text, options, signal) {
  const windows = process.platform === 'win32';
  const gain = options.playbackGain ?? 1;
  if (windows ? options.volume === 0 : gain === 0) return;
  const audio = await synthesize(text, options, windows, signal);
  signal.throwIfAborted();
  await withAudioFile(windows ? 'wav' : 'mp3', async file => {
    await writeFile(file, audio, {signal});
    if (windows) {
      await runPlayer('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', windowsPlayer], {
        signal, env: {...process.env, BLIVECHAT_SAY_AUDIO_FILE: file},
      });
    } else {
      await playMacAudio(file, {audioDevice: options.audioDevice, gain, signal});
    }
  });
}

export function speakFishAudio(text, options) {
  return runPlayback(async signal => {
    try {
      await speak(text, options, signal);
    } catch (error) {
      if (error.name === 'TimeoutError') throw new Error('Fish Audio 请求超时', {cause: error});
      throw error;
    }
  });
}
