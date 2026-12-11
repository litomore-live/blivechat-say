import {spawn} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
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

export function runPlayer(command, args, {signal, ...options}) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, signal, ...options});
    let failure;
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.once('error', error => { failure = error; });
    child.once('close', code => {
      if (code === 0) resolve();
      else reject(failure ?? new Error(stderr.trim() || `音频播放失败（退出代码 ${code}）`));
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
