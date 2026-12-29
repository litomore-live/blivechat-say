import {readFile} from 'node:fs/promises';
import {speakEdge} from '../../voices/src/edge.js';
import {preferredVoice, sourceForVoice, speechOptions, userSettings, voiceDisabled} from './config.js';
import {isFishVoice, speakFishAudio, synthesizeFishAudio} from './fish-audio.js';
import {cleanText, replaceContent} from './messages.js';
import {playMacAudio, playOnlineAudio, runPlayback, runPlayer, withAudioFile} from './playback.js';
import {detectLanguage, hasLocalizedAnnouncement} from './voice-selection.js';
import {cloudSource, cloudSources, missingCredentials, providers} from './providers.js';
import {synthesizeCloud} from './cloud-tts.js';
import {LocalizedError} from './localized-error.js';

export function previewSpeech(sample, {author, useExactVoice = false, ...context}) {
  const {config} = context;
  const text = cleanText(replaceContent(sample, config.default.replacements), config.maxLength);
  if (!text) throw new LocalizedError('Preview text is empty after applying the readings.', '试听文本不能为空');
  const language = useExactVoice ? undefined : detectLanguage(text);
  const preferred = preferredVoice(config, author);
  if (cloudSource(preferred) && voiceDisabled(config, preferred)) {
    throw new LocalizedError('Enable and save this service before previewing.', '请先启用此服务并保存，再试听。');
  }
  return speakAnnouncement({text, author, language, contentLanguage: language}, {...context, runEdge: context.runEdge ?? runPlayer});
}

function speechParts({text, author, voice, language, contentLanguage, prefixPart, autoSelectVoice}, {
  config, catalog, platform = process.platform,
}, live = false) {
  const viewerGain = userSettings(config, author)?.playbackGain ?? 1;
  if (viewerGain === 0) return [];
  const options = speechOptions(config, {platform, author, catalog, language, autoSelectVoice, voice});
  // Windows backends take an integer volume. macOS applies gain during playback.
  if (platform === 'win32' && viewerGain !== 1) {
    options.volume = Math.min(100, Math.round((options.volume ?? 100) * viewerGain));
    if (options.volume === 0) return [];
  }
  const gainFor = voice => platform === 'darwin' ? (config.default.playbackGains[sourceForVoice(voice)] ?? 1) * viewerGain : 1;

  const part = (text, options) => {
    const source = sourceForVoice(options.voice);
    // Saving assignments before setting up credentials must not break live playback.
    // Previews still report missing credentials so setup failures remain visible.
    if (live && Object.hasOwn(providers, source) && missingCredentials(source).length) {
      const {voice, ...local} = options;
      return {text, options: local, source: 'native', gain: gainFor(voice) === 0 ? 0 : gainFor(undefined)};
    }
    if (source !== 'native') {
      const timeoutSeconds = source === 'fish' ? config.fishAudioTimeoutSeconds : config.providerTimeoutSeconds[source];
      options = {...options, timeoutSeconds};
    }
    return {text, options, source, gain: gainFor(options.voice)};
  };

  const preferred = preferredVoice(config, author);
  // Explicit provider choices read the whole announcement, regardless of detected language.
  if (voiceDisabled(config, voice || preferred) || cloudSource(options.voice)) return [part(text, options)];
  if (contentLanguage && !hasLocalizedAnnouncement(contentLanguage) && !isFishVoice(voice || preferred)) {
    const matchedVoice = catalog.match(contentLanguage, preferred);
    if (matchedVoice) options.voice = matchedVoice;
  }
  if (prefixPart && !isFishVoice(options.voice)) {
    const prefixOptions = prefixPart.language
      ? speechOptions(config, {platform, author, catalog, language: prefixPart.language})
      : speechOptions(config, {platform});
    if (options.volume !== undefined) prefixOptions.volume = options.volume;
    if (prefixOptions.voice !== options.voice) {
      const rest = text.slice(prefixPart.text.length).trimStart();
      if (!rest || rest === '…') return [part(text, prefixOptions)];
      return [part(prefixPart.text, prefixOptions), part(rest, options)];
    }
  }
  return [part(text, options)];
}

async function playParts(parts, {
  say, saySegments, sayFish = speakFishAudio, playAudio = playMacAudio, runEdge,
  platform = process.platform, isStopped = () => false,
}, audio = []) {
  if (saySegments && parts.length === 2 && parts.every(part => part.source === 'native' && part.gain === 1)) {
    const {voice, ...settings} = parts[1].options;
    return saySegments(parts.map(({text, options}) => ({text, voice: options.voice})), settings);
  }
  for (const [index, {text, options, source, gain}] of parts.entries()) {
    if (index && isStopped()) return;
    if (!gain || (cloudSources.includes(source) && options.volume === 0)) continue;
    const {audioDevice, ...synthesisOptions} = options;
    if (audio[index] || cloudSources.includes(source) || (source === 'edge' && runEdge)) {
      await runPlayback(async signal => {
        const buffer = audio[index] ?? (source === 'edge'
          ? await synthesizeEdgeAudio(text, options, signal, {platform, runEdge})
          : await synthesizeCloud(text, options, signal));
        await playOnlineAudio(buffer, {source, audioDevice, gain, volume: options.volume, signal, platform, playAudio});
      });
    } else if (source === 'fish') {
      await sayFish(text, {...options, playbackGain: gain});
    } else if (gain === 1) {
      await say(text, options);
    } else {
      await runPlayback(signal => withAudioFile(source === 'edge' ? 'mp3' : 'caf', async file => {
        signal.throwIfAborted();
        await say(text, {...synthesisOptions, outputFile: file});
        signal.throwIfAborted();
        await playAudio(file, {audioDevice, gain, signal});
      }));
    }
  }
}

export async function speakAnnouncement(announcement, context) {
  return playParts(speechParts(announcement, context), context);
}

// Give each export its own abort signal so dropping one item never stops another voice.
async function synthesizeEdgeAudio(text, {audioDevice, timeoutSeconds, ...options}, parent, {platform = process.platform, runEdge = runPlayer}) {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(timeoutSeconds * 1000)]);
  try {
    return await withAudioFile('mp3', async outputFile => {
      signal.throwIfAborted();
      await speakEdge(text, {...options, outputFile}, {
        platform, cancelled: () => signal.aborted,
        run: (command, args, {input}) => runEdge(command, args, {input, signal}),
      });
      signal.throwIfAborted();
      return readFile(outputFile, {signal});
    });
  } catch (error) {
    parent.throwIfAborted();
    if (!signal.aborted) throw error;
    throw new LocalizedError(`Edge synthesis timed out after ${timeoutSeconds} s.`, `Edge 合成超时（${timeoutSeconds} 秒）`, {cause: error});
  }
}

// Only online parts need to be ready before the announcement takes the speaker.
export function planAnnouncement(announcement, context) {
  const parts = speechParts(announcement, context, true).filter(({gain, options}) => gain && options.volume !== 0);
  const sources = [...new Set(parts.map(part => part.source).filter(source => source !== 'native'))];
  const play = audio => playParts(parts, context, audio);
  if (!sources.length) return {play};

  return {
    sources, play,
    key: JSON.stringify(parts.map(({text, options: {voice, rate, volume}}) => [text, voice, rate, volume])),
    async prepare(signal) {
      const audio = [];
      for (const [index, {text, source, options}] of parts.entries()) {
        signal.throwIfAborted();
        if (source === 'fish') audio[index] = await synthesizeFishAudio(text, options, signal, context.platform);
        if (cloudSources.includes(source)) audio[index] = await synthesizeCloud(text, options, signal);
        if (source === 'edge') audio[index] = await synthesizeEdgeAudio(text, options, signal, context);
      }
      return audio;
    },
  };
}
