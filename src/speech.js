import {preferredVoice, speechOptions} from './config.js';
import {hasLocalizedAnnouncement} from './voice-selection.js';

export async function speakAnnouncement({text, author, voice, language, contentLanguage, prefixPart, autoSelectVoice}, {config, catalog, say, saySegments, isStopped = () => false}) {
  const options = speechOptions(config, {author, catalog, language, autoSelectVoice});
  if (voice) options.voice = voice;
  if (contentLanguage && !hasLocalizedAnnouncement(contentLanguage)) {
    const matchedVoice = catalog.match(contentLanguage, preferredVoice(config, author));
    if (matchedVoice) options.voice = matchedVoice;
  }
  if (prefixPart) {
    const prefixOptions = prefixPart.language
      ? speechOptions(config, {author, catalog, language: prefixPart.language})
      : speechOptions(config);
    if (prefixOptions.voice !== options.voice) {
      const rest = text.slice(prefixPart.text.length).trimStart();
      if (!rest || rest === '…') return say(text, prefixOptions);
      if (saySegments) {
        const {voice, ...settings} = options;
        return saySegments([{text: prefixPart.text, voice: prefixOptions.voice}, {text: rest, voice}], settings);
      }
      await say(prefixPart.text, prefixOptions);
      if (isStopped()) return;
      return say(rest, options);
    }
  }
  return say(text, options);
}
