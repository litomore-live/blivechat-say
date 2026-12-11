import {preferredVoice, speechOptions} from './config.js';
import {isFishVoice, speakFishAudio} from './fish-audio.js';
import {cleanText, replaceContent} from './messages.js';
import {playMacAudio, runPlayback, withAudioFile} from './playback.js';
import {detectLanguage, hasLocalizedAnnouncement} from './voice-selection.js';

export function previewSpeech(sample, {config, catalog, say, useExactVoice = false}) {
  const text = cleanText(replaceContent(sample, config.default.replacements), config.maxLength);
  if (!text) throw new Error('试听文本不能为空');
  const language = useExactVoice ? undefined : detectLanguage(text);
  return speakAnnouncement({text, language, contentLanguage: language}, {config, catalog, say});
}

function sourceForVoice(voice) {
  if (isFishVoice(voice)) return 'fish';
  return voice?.startsWith('edge:') ? 'edge' : 'native';
}

export async function speakAnnouncement({text, author, voice, language, contentLanguage, prefixPart, autoSelectVoice}, {
  config, catalog, say, saySegments, platform = process.platform, isStopped = () => false,
}) {
  const options = speechOptions(config, {platform, author, catalog, language, autoSelectVoice});
  const gainFor = voice => platform === 'darwin' ? config.default.playbackGains[sourceForVoice(voice)] : 1;

  function play(text, options) {
    const {audioDevice, ...synthesisOptions} = options;
    const source = sourceForVoice(options.voice);
    const gain = gainFor(options.voice);
    if (gain === 0) return;
    if (source === 'fish') return speakFishAudio(text, {...options, playbackGain: gain});
    if (gain === 1) return say(text, options);

    const extension = source === 'edge' ? 'mp3' : 'caf';
    return runPlayback(signal => withAudioFile(extension, async file => {
      signal.throwIfAborted();
      await say(text, {...synthesisOptions, outputFile: file});
      await playMacAudio(file, {audioDevice, gain, signal});
    }));
  }

  if (voice) options.voice = voice;
  const preferred = preferredVoice(config, author);
  if (contentLanguage && !hasLocalizedAnnouncement(contentLanguage) && !isFishVoice(voice || preferred)) {
    const matchedVoice = catalog.match(contentLanguage, preferred);
    if (matchedVoice) options.voice = matchedVoice;
  }
  if (isFishVoice(options.voice)) return play(text, options);
  if (prefixPart) {
    const prefixOptions = prefixPart.language
      ? speechOptions(config, {platform, author, catalog, language: prefixPart.language})
      : speechOptions(config, {platform});
    if (prefixOptions.voice !== options.voice) {
      const rest = text.slice(prefixPart.text.length).trimStart();
      if (!rest || rest === '…') return play(text, prefixOptions);
      if (saySegments && !isFishVoice(prefixOptions.voice) && gainFor(prefixOptions.voice) === 1 && gainFor(options.voice) === 1) {
        const {voice, ...settings} = options;
        return saySegments([{text: prefixPart.text, voice: prefixOptions.voice}, {text: rest, voice}], settings);
      }
      await play(prefixPart.text, prefixOptions);
      if (isStopped()) return;
      return play(rest, options);
    }
  }
  return play(text, options);
}
