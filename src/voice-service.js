import {getVoices} from '../../voices/src/index.js';
import pickerVoices from '../../voices/voices.json' with {type: 'json'};
import {createPickerCatalog} from '../../voices/src/picker-names.js';

export const picker = createPickerCatalog(pickerVoices);

export async function listVoices(source = 'native') {
  const available = await getVoices({source});
  return available.map(voice => ({...voice, displayName: picker.displayName(voice.identifier ?? voice.name) ?? voice.name}));
}

export function configuredVoices(config) {
  const hasEdge = [config.default, ...Object.values(config.users)].some(settings => settings.voice?.startsWith('edge:'));
  return listVoices(hasEdge ? 'all' : 'native');
}
