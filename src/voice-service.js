import {cloudSources, providerVoices} from './providers.js';
import {getVoices} from '../../voices/src/index.js';
import {voiceNames, withVoiceNames} from '../../voices/src/picker-names.js';
import {defaultFishVoice, fishVoice, isFishVoice} from './fish-audio.js';

export function resolveVoice(input, catalog) {
  const id = voiceNames.resolve(input);
  // Edge names can trigger on-demand discovery. Missing system voices must
  // leave the original input available for a local name or alias.
  return id.startsWith('edge:') || catalog.has(id) ? id : input;
}

export async function listVoices(source = 'native', enumerate = getVoices) {
  if (cloudSources.includes(source)) return providerVoices(source);
  if (source === 'fish') return [fishVoice(defaultFishVoice)];
  return withVoiceNames(await enumerate({source}));
}

export async function configuredVoices(config) {
  const preferred = [config.default, ...Object.values(config.users)].map(settings => settings.voice);
  const hasEdge = preferred.some(voice => voice?.startsWith('edge:'));
  const saved = config.fishAudioVoices;
  const fish = [...preferred.filter(isFishVoice), ...Object.keys(saved).map(id => `fish:${id}`)];
  const online = [...new Set([defaultFishVoice, ...fish])]
    .map(voice => fishVoice(voice, saved[voice.slice(5).toLowerCase()]));
  const extra = [...(config.customProviderVoices ?? []), ...preferred];
  return [...await listVoices(hasEdge ? 'all' : 'native'), ...online, ...cloudSources.flatMap(id => providerVoices(id, extra, config.providerVoiceNames))];
}
