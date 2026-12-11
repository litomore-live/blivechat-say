import {parseArgs} from 'node:util';
import {resolve} from 'node:path';
import * as voices from '../../voices/src/index.js';
import {defaultConfigPath, initializeConfig} from './config.js';
import {openVoiceState} from './voice-state.js';
import {watchConfig} from './watch-config.js';
import {SpeechQueue} from './queue.js';
import {maintainPluginConnection} from './client.js';
import {configuredVoices, listVoices, picker} from './voice-service.js';
import {previewSpeech, speakAnnouncement} from './speech.js';
import {cancelPlayback} from './playback.js';

const {say, saySegments, getVoices, killRunningSay} = voices;
const stopSpeech = () => Promise.all([cancelPlayback(), killRunningSay()]);

async function main() {
  const {values} = parseArgs({options: {
    edge: {type: 'boolean'}, fish: {type: 'boolean'}, config: {type: 'string'}, voices: {type: 'boolean'}, test: {type: 'string'}, check: {type: 'boolean'},
    'init-config': {type: 'boolean'}, 'migrate-state': {type: 'boolean'}, 'migrate-initial-voices': {type: 'boolean'}, help: {type: 'boolean'},
  }});
  if (values.help) {
    console.log(`用法：node src/index.js [--config 文件] [--voices [--edge | --fish] | --test "你好" | --check | --init-config | --migrate-state | --migrate-initial-voices]\n默认配置：${defaultConfigPath}`);
    return;
  }
  if (!['darwin', 'win32'].includes(process.platform)) throw new Error('仅支持 macOS 和 Windows');
  if (values.voices) {
    if (values.edge && values.fish) throw new Error('请指定一个音色来源');
    console.table(values.fish ? await listVoices('fish') : await getVoices({source: values.edge ? 'edge' : 'native'}));
    return;
  }
  const explicitPath = values.config || process.env.BLIVECHAT_SAY_CONFIG;
  const path = explicitPath ? resolve(explicitPath) : defaultConfigPath;
  if (!explicitPath || values['init-config']) await initializeConfig({path});
  if (values['init-config']) {
    console.log(`配置已就绪：${path}`);
    return;
  }
  if (values['migrate-state'] || values['migrate-initial-voices']) {
    const state = openVoiceState(path);
    try {
      const result = state.migrate({importInitialVoices: values['migrate-initial-voices']});
      console.log(JSON.stringify({...result, audioBackup: state.migrateAudioSettings()}, null, 2));
    }
    finally { state.close(); }
    return;
  }
  if (values.check || values.test !== undefined) {
    const settings = await watchConfig({path, getVoices: configuredVoices, keepLegacyAudioConfig: true});
    const {config, catalog} = settings;
    settings.close();
    if (values.check) {
      console.log(`配置检查通过：${path}`);
      return;
    }
    const stop = () => { void stopSpeech().finally(() => process.exit(0)); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    await previewSpeech(values.test, {config, catalog, say});
    return;
  }
  let queue;
  const settings = await watchConfig({path, getVoices: configuredVoices, onChange: config => {
    if (queue) {
      queue.maxQueueSize = config.maxQueueSize;
      queue.maxAgeSeconds = config.maxAgeSeconds;
      if (queue.pending.length > config.maxQueueSize) queue.pending.splice(0, queue.pending.length - config.maxQueueSize);
    }
  }});
  function createQueue() {
    const sessionQueue = new SpeechQueue({
      ...settings.config,
      speak: announcement => speakAnnouncement(announcement, {
        config: settings.config, catalog: settings.catalog, say, saySegments, isStopped: () => sessionQueue.stopped,
      }),
      cancel: stopSpeech,
      onError: error => console.error(`播报失败：${error.message}`),
    });
    queue = sessionQueue;
    return sessionQueue;
  }
  let client;
  try {
    client = maintainPluginConnection({
      port: process.env.BLC_PORT, token: process.env.BLC_TOKEN, getConfig: () => settings.config, configPath: path, createQueue,
      resolveVoice: picker.resolve, setUserVoice: settings.setUserVoice,
      onStop: error => {
        settings.close();
        if (error) console.error(error.message);
        else console.log('blivechat 已断开，插件退出');
        process.exit(error ? 1 : 0);
      },
    });
  } catch (error) {
    settings.close();
    throw error;
  }
  process.once('SIGINT', () => { void client.stop(); });
  process.once('SIGTERM', () => { void client.stop(); });
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
