import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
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
    const bundled = fileURLToPath(new URL('../native/play-audio', import.meta.url));
    if (existsSync(bundled)) return runPlayer(bundled, [file, audioDevice, String(gain)], {signal});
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

// Cloud adapters all return MP3. Use Windows' built-in media player without
// requiring the optional Edge Python environment or modifying system volume.
const windowsCloudPlayer = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationCore
$player = [System.Windows.Media.MediaPlayer]::new()
$frame = [System.Windows.Threading.DispatcherFrame]::new()
$timer = [System.Windows.Threading.DispatcherTimer]::new()
$timer.Interval = [TimeSpan]::FromSeconds(15)
$timer.add_Tick({ $frame.Continue = $false })
$player.add_MediaOpened({
  $timer.Stop()
  if ($player.NaturalDuration.HasTimeSpan) {
    $timer.Interval = $player.NaturalDuration.TimeSpan.Add([TimeSpan]::FromSeconds(10))
  } else { $timer.Interval = [TimeSpan]::FromMinutes(5) }
  $timer.Start()
})
$player.add_MediaFailed({ $frame.Continue = $false })
$player.add_MediaEnded({ $script:finished = $true; $frame.Continue = $false })
try {
  $player.Volume = [int]$env:BLIVECHAT_SAY_VOLUME / 100.0
  $player.Open([Uri]::new($env:BLIVECHAT_SAY_AUDIO_FILE))
  $timer.Start()
  $player.Play()
  [System.Windows.Threading.Dispatcher]::PushFrame($frame)
  if (!$script:finished) { throw 'MP3 playback failed' }
} finally { $timer.Stop(); $player.Close() }
`;

export function playOnlineAudio(audio, {source, audioDevice, gain, volume = 100, signal, platform = process.platform, playAudio = playMacAudio}) {
  const wav = platform === 'win32' && source === 'fish';
  return withAudioFile(wav ? 'wav' : 'mp3', async file => {
    await writeFile(file, audio, {signal});
    signal.throwIfAborted();
    if (platform === 'darwin') return playAudio(file, {audioDevice, gain, signal});
    if (source !== 'edge') {
      return runPlayer('powershell.exe', ['-NoProfile', '-NonInteractive', '-STA', '-Command', wav ? windowsPlayer : windowsCloudPlayer], {
        signal, env: {...process.env, BLIVECHAT_SAY_AUDIO_FILE: file, BLIVECHAT_SAY_VOLUME: String(volume)},
      });
    }
    // Use the same Python environment and Windows MP3 player as the voices backend.
    const python = process.env.VOICES_EDGE_PYTHON || fileURLToPath(new URL('../../voices/.build/edge-tts/Scripts/python.exe', import.meta.url));
    const script = 'import sys; from edge_playback.win32_playback import play_mp3_win32; play_mp3_win32(sys.argv[1])';
    return runPlayer(python, ['-c', script, file], {signal});
  });
}
