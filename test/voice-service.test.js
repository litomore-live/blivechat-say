import assert from 'node:assert/strict';
import test from 'node:test';
import {createVoiceCatalog} from '../src/voice-selection.js';
import {listVoices, resolveVoice} from '../src/voice-service.js';

test('the current host determines which system voices can be selected by chat name', async () => {
  const binbin = {name: 'Binbin (Enhanced)', identifier: 'com.apple.voice.enhanced.zh-CN.Binbin'};
  const other = {name: 'Local voice', aliases: ['Local']};
  const voices = await listVoices('native', async ({source}) => {
    assert.equal(source, 'native');
    return [binbin, other];
  });
  assert.deepEqual(voices, [{...binbin, displayName: '彬彬'}, {...other, displayName: other.name}]);
  const catalog = createVoiceCatalog(voices);
  assert.equal(resolveVoice('彬 彬', catalog), binbin.identifier);
  assert.equal(resolveVoice('Local', catalog), 'Local');
  assert.equal(catalog.has(resolveVoice('婷婷', catalog)), false);
  const changed = createVoiceCatalog([{...binbin, enabled: false}, {name: '彬彬'}]);
  assert.equal(resolveVoice('彬彬', changed), '彬彬');
});

test('Edge commands still trigger discovery without adding online voices to the native list', async () => {
  const catalog = createVoiceCatalog(await listVoices('native', async () => []));
  const id = resolveVoice('晓晓', catalog);
  assert.equal(id, 'edge:zh-CN-XiaoxiaoNeural');
  assert.equal(catalog.has(id), false);
  const online = await listVoices('edge', async ({source}) => {
    assert.equal(source, 'edge');
    return [{name: id, identifier: id, engine: 'edge'}];
  });
  assert.equal(createVoiceCatalog(online).get(id).displayName, '晓晓');
  assert.equal(resolveVoice('fish:default', catalog), 'fish:default');
});
