import {access} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {build, createServer, preview} from 'vite';
import {say} from '../../voices/src/index.js';
import {initializeConfig} from '../src/config.js';
import {createUiApi} from '../src/ui-api.js';
import {configuredVoices, listVoices} from '../src/voice-service.js';

try {
  const {values} = parseArgs({options: {config: {type: 'string'}, port: {type: 'string'}, dev: {type: 'boolean'}}});
  if (!['darwin', 'win32'].includes(process.platform)) throw new Error('语音控制台仅支持 macOS 和 Windows');
  const port = Number(values.port ?? 3210);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口必须是 1 到 65535 的整数');
  const explicitPath = values.config || process.env.BLIVECHAT_SAY_CONFIG;
  const path = explicitPath ? resolve(explicitPath) : await initializeConfig();
  const root = fileURLToPath(new URL('../ui', import.meta.url));
  const local = {host: '127.0.0.1', port, strictPort: true, cors: false};
  const api = createUiApi(path, {list: listVoices, configured: configuredVoices, play: say});
  const attach = server => { server.middlewares.use(api); };
  const options = {root, server: local, preview: local, plugins: [
    {name: 'blivechat-say-api', configureServer: attach, configurePreviewServer: attach},
  ]};
  if (explicitPath) await access(path);
  if (values.dev) {
    const server = await createServer(options);
    await server.listen();
  } else {
    await build({root});
    await preview(options);
  }
  console.log(`语音播报控制台：http://${local.host}:${port}`);
} catch (error) {
  console.error(`控制台启动失败：${error.message}`);
  process.exitCode = 1;
}
