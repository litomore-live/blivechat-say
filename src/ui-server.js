import {execFile} from 'node:child_process';
import {once} from 'node:events';
import {readdir, readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {extname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {say} from '../../voices/src/index.js';
import {createUiApi} from './ui-api.js';
import {configuredVoices, listVoices} from './voice-service.js';

const host = '127.0.0.1';
const dist = fileURLToPath(new URL('../ui/dist', import.meta.url));
const types = {'.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.webp': 'image/webp'};

export function consoleApi(path) {
  return createUiApi(path, {list: listVoices, configured: configuredVoices, play: say});
}

// Keep one build together even if Vite replaces dist while the plugin is running.
// Only serve known output files. Request paths never become filesystem paths.
async function loadFiles(root) {
  const index = {type: 'text/html; charset=utf-8', body: await readFile(join(root, 'index.html'))};
  const files = new Map([['/', index], ['/index.html', index]]);
  const entries = await readdir(join(root, 'assets'), {withFileTypes: true});
  for (const entry of entries) {
    const type = types[extname(entry.name)];
    if (entry.isFile() && type) {
      files.set(`/assets/${entry.name}`, {type, body: await readFile(join(root, 'assets', entry.name))});
    }
  }
  return files;
}

function openUrl(url) {
  const run = promisify(execFile);
  return process.platform === 'win32'
    ? run('rundll32.exe', ['url.dll,FileProtocolHandler', url], {windowsHide: true})
    : run('/usr/bin/open', [url]);
}

export async function startUiServer(path, {port, openBrowser}, {root = dist, open = openUrl, log = console.log, warn = console.warn} = {}) {
  const files = await loadFiles(root);
  const api = consoleApi(path);
  const server = createServer((request, response) => {
    void api(request, response, () => {
      const file = files.get(request.url.split('?', 1)[0]);
      if (!file || !['GET', 'HEAD'].includes(request.method)) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, {'Content-Type': file.type, 'Cache-Control': 'no-cache'});
      response.end(file.body);
    });
  });
  server.listen(port, host);
  await once(server, 'listening');
  const url = `http://${host}:${server.address().port}`;
  log(`语音播报控制台：${url}`);
  if (openBrowser) {
    void Promise.try(open, url).catch(error => warn(`无法打开浏览器，请手动访问 ${url}：${error.message}`));
  }
  return server;
}

export async function startPluginUi(path, ui, {warn = console.warn, ...options} = {}) {
  if (!ui.enabled) return;
  try {
    return await startUiServer(path, ui, {warn, ...options});
  } catch (error) {
    const reason = error.code === 'EADDRINUSE' ? `端口 ${ui.port} 已被占用`
      : error.code === 'ENOENT' ? '缺少前端文件，请运行 npm run ui:build 后重启插件' : error.message;
    warn(`控制台启动失败，语音播报继续运行：${reason}`);
  }
}
