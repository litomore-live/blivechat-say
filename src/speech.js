import {readFile} from 'node:fs/promises';
import {speakEdge} from '../../voices/src/edge.js';
import {preferredVoice, speechOptions, userSettings} from './config.js';
import {isFishVoice, speakFishAudio, synthesizeFishAudio} from './fish-audio.js';
import {cleanText, replaceContent} from './messages.js';
import {playMacAudio, playOnlineAudio, runPlayback, runPlayer, withAudioFile} from './playback.js';
import {detectLanguage, hasLocalizedAnnouncement} from './voice-selection.js';
import {LocalizedError} from './localized-error.js';

export function previewSpeech(sample, {config, catalog, say, sayFish, author, platform, useExactVoice = false}) {
  const text = cleanText(replaceContent(sample, config.default.replacements), config.maxLength);
  if (!text) throw new LocalizedError('Preview text is empty after applying the readings.', '试听文本不能为空');
  const language = useExactVoice ? undefined : detectLanguage(text);
  return speakAnnouncement({text, author, language, contentLanguage: language}, {config, catalog, say, sayFish, platform});
}

function sourceForVoice(voice) {
  if (isFishVoice(voice)) return 'fish';
  return voice?.startsWith('edge:') ? 'edge' : 'native';
}

function speechParts({text, author, voice, language, contentLanguage, prefixPart, autoSelectVoice}, {
  config, catalog, platform = process.platform,
}) {
  const viewerGain = userSettings(config, author)?.playbackGain ?? 1;
  if (viewerGain === 0) return [];
  const options = speechOptions(config, {platform, author, catalog, language, autoSelectVoice, voice});
  // Windows backends take an integer volume. macOS applies gain during playback.
  if (platform === 'win32' && viewerGain !== 1) {
    options.volume = Math.min(100, Math.round((options.volume ?? 100) * viewerGain));
    if (options.volume === 0) return [];
  }
  const gainFor = voice => platform === 'darwin' ? config.default.playbackGains[sourceForVoice(voice)] * viewerGain : 1;

  const part = (text, options) => {
    const source = sourceForVoice(options.voice);
    if (source === 'fish') options = {...options, timeoutSeconds: config.fishAudioTimeoutSeconds};
    return {text, options, source, gain: gainFor(options.voice)};
  };

  const preferred = preferredVoice(config, author);
  // Keep the entire Fish announcement in the fallback voice, including its introduction.
  if (!config.fishAudioEnabled && isFishVoice(voice || preferred)) return [part(text, options)];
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
  say, saySegments, sayFish = speakFishAudio, playAudio = playMacAudio,
  platform = process.platform, isStopped = () => false,
}, audio = []) {
  if (saySegments && parts.length === 2 && parts.every(part => part.source === 'native' && part.gain === 1)) {
    const {voice, ...settings} = parts[1].options;
    return saySegments(parts.map(({text, options}) => ({text, voice: options.voice})), settings);
  }
  for (const [index, {text, options, source, gain}] of parts.entries()) {
    if (index && isStopped()) return;
    if (!gain) continue;
    const {audioDevice, ...synthesisOptions} = options;
    if (audio[index]) {
      await runPlayback(signal => playOnlineAudio(audio[index], {source, audioDevice, gain, signal, platform, playAudio}));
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
function synthesizeEdgeAudio(text, {audioDevice, ...options}, signal, {platform = process.platform, runEdge = runPlayer}) {
  return withAudioFile('mp3', async outputFile => {
    signal.throwIfAborted();
    await speakEdge(text, {...options, outputFile}, {
      platform, cancelled: () => signal.aborted,
      run: (command, args, {input}) => runEdge(command, args, {input, signal}),
    });
    return readFile(outputFile, {signal});
  });
}

// Only online parts need to be ready before the announcement takes the speaker.
export function planAnnouncement(announcement, context) {
  const parts = speechParts(announcement, context).filter(({gain, source, options}) =>
    gain && !(source === 'fish' && options.volume === 0));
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
        if (source === 'edge') audio[index] = await synthesizeEdgeAudio(text, options, signal, context);
      }
      return audio;
    },
  };
}
