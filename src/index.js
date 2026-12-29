import {parseArgs} from 'node:util';
import {resolve} from 'node:path';
import * as voices from '../../voices/src/index.js';
import {configureFetchProxy} from './proxy.js';
import {defaultConfigPath, initializeConfig} from './config.js';
import {openVoiceState} from './voice-state.js';
import {openHistory} from './history.js';
import {watchConfig} from './watch-config.js';
import {SpeechQueue} from './queue.js';
import {maintainPluginConnection} from './client.js';
import {configuredVoices, listVoices, resolveVoice} from './voice-service.js';
import {planAnnouncement, previewSpeech} from './speech.js';
import {cancelPlayback} from './playback.js';
import {startPluginUi} from './ui-server.js';

const {say, saySegments, killRunningSay} = voices;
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
  configureFetchProxy();
  if (values.voices) {
    if (values.edge && values.fish) throw new Error('请指定一个音色来源');
    console.table(await listVoices(values.fish ? 'fish' : values.edge ? 'edge' : 'native'));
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
    queue?.updateLimits(config);
  }});
  const history = openHistory(path);
  function createQueue() {
    const sessionQueue = new SpeechQueue({
      ...settings.config,
      plan: announcement => planAnnouncement(announcement, {
        config: settings.config, catalog: settings.catalog, say, saySegments, isStopped: () => sessionQueue.stopped,
      }),
      cancel: stopSpeech,
      onError: (error, announcement) => {
        console.error(`播报失败：${error.message}`);
        history?.speechFailed(error, announcement);
      },
    });
    queue = sessionQueue;
    return sessionQueue;
  }
  let client;
  let ui;
  try {
    client = maintainPluginConnection({
      history, port: process.env.BLC_PORT, token: process.env.BLC_TOKEN, getConfig: () => settings.config, configPath: path, createQueue,
      resolveVoice: input => resolveVoice(input, settings.catalog), setUserVoice: settings.setUserVoice,
      onStop: error => {
        history?.system('disconnected');
        history?.close();
        ui?.close();
        settings.close();
        if (error) console.error(error.message);
        else console.log('blivechat 已断开，插件退出');
        process.exit(error ? 1 : 0);
      },
    });
  } catch (error) {
    history?.close();
    settings.close();
    throw error;
  }
  // Keep the handlers registered during shutdown. Otherwise signal-exit can
  // re-send the signal while native voice enumeration is still running.
  process.on('SIGINT', () => { void client.stop(); });
  process.on('SIGTERM', () => { void client.stop(); });
  // The console belongs to the plugin process and survives WebSocket retries.
  ui = await startPluginUi(path, settings.config.ui);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
