import {resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {configureFetchProxy} from '../src/proxy.js';
import {initializeConfig, loadConfig} from '../src/config.js';
import {consoleApi, startUiServer} from '../src/ui-server.js';
import {ensureUiBuild, root} from './ui-build.mjs';

try {
  const {values} = parseArgs({options: {config: {type: 'string'}, port: {type: 'string'}, dev: {type: 'boolean'}}});
  if (!['darwin', 'win32'].includes(process.platform)) throw new Error('语音控制台仅支持 macOS 和 Windows');
  configureFetchProxy();
  const explicitPath = values.config || process.env.BLIVECHAT_SAY_CONFIG;
  const path = explicitPath ? resolve(explicitPath) : await initializeConfig();
  const {ui} = await loadConfig(path);
  const port = Number(values.port ?? ui.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('端口必须是 1 到 65535 的整数');
  if (values.dev) {
    const {createServer} = await import('vite');
    const local = {host: '127.0.0.1', port, strictPort: true, cors: false};
    const server = await createServer({root, server: local, plugins: [
      {name: 'blivechat-say-api', configureServer(server) { server.middlewares.use(consoleApi(path)); }},
    ]});
    await server.listen();
    console.log(`语音播报控制台：http://${local.host}:${port}`);
  } else {
    await ensureUiBuild();
    await startUiServer(path, {port});
  }
} catch (error) {
  console.error(`控制台启动失败：${error.message}`);
  process.exitCode = 1;
}
