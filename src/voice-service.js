import {getVoices} from '../../voices/src/index.js';
import pickerVoices from '../../voices/voices.json' with {type: 'json'};
import {createPickerCatalog} from '../../voices/src/picker-names.js';
import {defaultFishVoice, fishVoice, isFishVoice} from './fish-audio.js';

export const picker = createPickerCatalog(pickerVoices);

export async function listVoices(source = 'native') {
  if (source === 'fish') return [fishVoice(defaultFishVoice)];
  const available = await getVoices({source});
  return available.map(voice => ({...voice, displayName: picker.displayName(voice.identifier ?? voice.name) ?? voice.name}));
}

export async function configuredVoices(config) {
  const preferred = [config.default, ...Object.values(config.users)].map(settings => settings.voice);
  const hasEdge = preferred.some(voice => voice?.startsWith('edge:'));
  const saved = config.fishAudioVoices;
  const fish = [...preferred.filter(isFishVoice), ...Object.keys(saved).map(id => `fish:${id}`)];
  const online = fish.length ? [...new Set([defaultFishVoice, ...fish])]
    .map(voice => fishVoice(voice, saved[voice.slice(5).toLowerCase()])) : [];
  return [...await listVoices(hasEdge ? 'all' : 'native'), ...online];
}
