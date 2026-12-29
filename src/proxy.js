import {execFileSync} from 'node:child_process';
import {isIPv6} from 'node:net';
import {EnvHttpProxyAgent, setGlobalDispatcher} from 'undici';

function readMacProxy() {
  try {
    return execFileSync('/usr/sbin/scutil', ['--proxy'], {encoding: 'utf8', timeout: 2000});
  } catch {
    return '';
  }
}

function macProxy(settings, protocol) {
  if (settings[protocol + 'Enable'] !== '1') return '';
  const host = settings[protocol + 'Proxy'];
  const port = Number(settings[protocol + 'Port']);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return '';
  return `http://${isIPv6(host) ? `[${host}]` : host}:${port}`;
}

export function proxyOptions(env, platform, readProxy = readMacProxy) {
  if (env.NODE_USE_ENV_PROXY === '0') return;
  let httpProxy = env.http_proxy ?? env.HTTP_PROXY ?? '';
  let httpsProxy = env.https_proxy ?? env.HTTPS_PROXY ?? '';
  const bypass = [env.no_proxy ?? env.NO_PROXY, 'localhost', '127.0.0.1', '::1'];
  if (!httpProxy && !httpsProxy && platform === 'darwin') {
    const output = readProxy();
    const settings = {};
    for (const [, key, value] of output.matchAll(/^\s*(HTTPS?\w+) : (\S+)$/gmu)) settings[key] = value;
    httpProxy = macProxy(settings, 'HTTP');
    httpsProxy = macProxy(settings, 'HTTPS');
    const exceptions = output.match(/ExceptionsList : <array> \{([^}]*)\}/u)?.[1] ?? '';
    for (const [, host] of exceptions.matchAll(/\d+ : (\S+)/gu)) bypass.push(host);
  }
  if (httpProxy || httpsProxy) return {httpProxy, httpsProxy, noProxy: bypass.filter(Boolean).join(',')};
}

export function configureFetchProxy() {
  const options = proxyOptions(process.env, process.platform);
  if (options) setGlobalDispatcher(new EnvHttpProxyAgent(options));
}
