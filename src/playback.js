import {spawn} from 'node:child_process';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {LocalizedError} from './localized-error.js';
import {ensureHelper} from '../../voices/src/helper.js';

const macPlayer = fileURLToPath(new URL('../native/play-audio.swift', import.meta.url));
const tasks = new Map();

export async function runPlayback(play) {
  const controller = new AbortController();
  const task = play(controller.signal);
  tasks.set(controller, task);
  try {
    await task;
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    tasks.delete(controller);
  }
}

export async function cancelPlayback() {
  const active = [...tasks];
  for (const [controller] of active) controller.abort();
  await Promise.allSettled(active.map(([, task]) => task));
}

export async function withAudioFile(extension, useFile) {
  const directory = await mkdtemp(join(tmpdir(), 'blivechat-say-audio-'));
  try {
    return await useFile(join(directory, `speech.${extension}`));
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
}

export function runPlayer(command, args, {signal, input, ...options}) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const stdio = [input === undefined ? 'ignore' : 'pipe', 'ignore', 'pipe'];
    const child = spawn(command, args, {stdio, windowsHide: true, signal, ...options});
    let failure;
    let stderr = '';
    if (child.stdin) {
      child.stdin.on('error', error => { failure = error; });
      child.stdin.end(input);
    }
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.once('error', error => { failure = error; });
    child.once('close', code => {
      if (code === 0) resolve();
      else if (failure) reject(failure);
      else if (stderr.trim()) reject(new Error(stderr.trim()));
      else reject(new LocalizedError(`Audio playback failed (exit code ${code}).`, `音频播放失败（退出代码 ${code}）`));
    });
  });
}

export async function playMacAudio(file, {audioDevice, gain, signal}) {
  if (!audioDevice) return runPlayer('/usr/bin/afplay', ['-v', String(gain), file], {signal});
  if (gain !== 1) {
    return runPlayer('/usr/bin/xcrun', ['swift', '-suppress-warnings', macPlayer, file, audioDevice, String(gain)], {signal});
  }
  const {command, args} = await ensureHelper();
  return runPlayer(command, [...args, '--play', file, audioDevice], {signal});
}

const windowsPlayer = `
$ErrorActionPreference = 'Stop'
$player = [System.Media.SoundPlayer]::new($env:BLIVECHAT_SAY_AUDIO_FILE)
try { $player.PlaySync() } finally { $player.Dispose() }
`;

export function playOnlineAudio(audio, {source, audioDevice, gain, signal, platform = process.platform, playAudio = playMacAudio}) {
  const wav = platform === 'win32' && source === 'fish';
  return withAudioFile(wav ? 'wav' : 'mp3', async file => {
    await writeFile(file, audio, {signal});
    signal.throwIfAborted();
    if (platform === 'darwin') return playAudio(file, {audioDevice, gain, signal});
    if (wav) {
      return runPlayer('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', windowsPlayer], {
        signal, env: {...process.env, BLIVECHAT_SAY_AUDIO_FILE: file},
      });
    }
    // Use the same Python environment and Windows MP3 player as the voices backend.
    const python = process.env.VOICES_EDGE_PYTHON || fileURLToPath(new URL('../../voices/.build/edge-tts/Scripts/python.exe', import.meta.url));
    const script = 'import sys; from edge_playback.win32_playback import play_mp3_win32; play_mp3_win32(sys.argv[1])';
    return runPlayer(python, ['-c', script, file], {signal});
  });
}
