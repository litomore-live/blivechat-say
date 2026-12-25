import WebSocket from 'ws';
import {Command, formatMessage, voiceChangeAnnouncement} from './messages.js';

const maxRetries = 8;
const eventLabels = new Map([
  [Command.FOLLOW, '关注'], [Command.ENTER, '进场'], [Command.LIKE, '点赞'], [Command.SHARE, '分享'],
]);

export function connectPlugin({port, token, history, config, getConfig = () => config, configPath = '所使用的 config.json', resolveVoice = input => input, setUserVoice, queue, log = console.log, onStop = () => {}, onReady = () => {}, heartbeatMs = 30_000, timeoutMs = 35_000, initTimeoutMs = 10_000,
  createSocket = (url, options) => new WebSocket(url, options)}) {
  if (!/^\d+$/u.test(String(port)) || Number(port) < 1 || Number(port) > 65535 || !token) {
    throw new Error('缺少或无效的 BLC_PORT / BLC_TOKEN；请从 blivechat 启动插件');
  }
  const socket = createSocket(`ws://localhost:${port}/api/plugin/websocket`, {
    headers: {Authorization: `Bearer ${token}`},
    handshakeTimeout: initTimeoutMs,
    maxPayload: 1024 * 1024,
    followRedirects: false,
  });
  let initialized = false;
  let stopped = false;
  let pendingMessages = Promise.resolve();
  let heartbeat;
  let receiveTimeout;
  const initTimeout = setTimeout(() => stop(new Error('等待 BLC_INIT 超时'), true), initTimeoutMs);

  function stop(error, retryable = false) {
    if (stopped) return;
    stopped = true;
    clearTimeout(initTimeout);
    clearTimeout(receiveTimeout);
    clearInterval(heartbeat);
    socket.terminate();
    return Promise.resolve(queue.stop()).catch(cancelError => {
      error ??= cancelError;
      retryable = false;
    }).then(() => onStop(error, retryable));
  }

  socket.on('open', () => {
    heartbeat = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({cmd: Command.HEARTBEAT, data: {}}));
    }, heartbeatMs);
  });
  socket.on('message', raw => {
    if (stopped) return;
    clearTimeout(receiveTimeout);
    receiveTimeout = setTimeout(() => stop(new Error('blivechat 心跳超时'), true), timeoutMs);
    let message;
    try {
      // Tornado may send JSON as binary frames; both binary and text are UTF-8 JSON.
      message = JSON.parse(raw.toString());
    } catch {
      log('忽略无效的 JSON 消息');
      return;
    }
    if (!initialized) {
      if (message?.cmd !== Command.INIT) return;
      if (!/^1\.\d+\.\d+/u.test(message.data?.sdkVersion ?? '')) {
        void stop(new Error('不兼容的 blivechat 插件 SDK 版本（需要 1.x）'));
        return;
      }
      initialized = true;
      clearTimeout(initTimeout);
      onReady();
      history?.system('connected');
      log(`已连接 blivechat ${message.data.blcVersion}，语音播报已就绪`);
      return;
    }
    if (message?.cmd === Command.ADMIN) {
      log(`请编辑 ${configPath}，保存后自动加载；followWebFallback 的修改需重启宿主`);
      return;
    }
    // Capture the original event even if speech is muted, delayed or deduplicated.
    try { history?.message(message, getConfig()); }
    catch (error) { log(`无法记录直播事件：${error.message}`); }
    // Keep a viewer's next chat behind their in-flight configuration change.
    pendingMessages = pendingMessages.then(() => handleMessage(message)).catch(error => log(error.message));
  });

  async function handleMessage(message) {
    if (stopped) return;
    let announcement = formatMessage(message, getConfig());
    if (announcement?.voiceRequest !== undefined) {
      const {author, voiceRequest, ownerRoomId} = announcement;
      if (!voiceRequest) {
        log('切换音色需要提供音色名称，用法：/voice 音色名称');
        return;
      }
      const voice = resolveVoice(voiceRequest);
      const displayName = await setUserVoice(author, voice, ownerRoomId);
      if (stopped) return;
      announcement = voiceChangeAnnouncement(author, voice, displayName, getConfig());
    }
    if (announcement) {
      queue.enqueue(announcement, {allowRepeat: Boolean(announcement.voice) || message.cmd === Command.GIFT});
      const label = eventLabels.get(message.cmd);
      if (label) {
        socket.send(JSON.stringify({cmd: 30, data: {level: 20, msg: `${label}事件已接收并加入语音队列`}}));
      }
    }
  }
  socket.on('unexpected-response', (_request, response) => {
    // Disabling the plugin or restarting the host revokes this process's token.
    const status = response.statusCode;
    void stop(new Error(`blivechat 拒绝连接（HTTP ${status}）`), status >= 500);
  });
  socket.on('error', error => { void stop(new Error(`连接 blivechat 失败：${error.message}`), true); });
  socket.on('close', () => { void stop(initialized ? undefined : new Error('blivechat 在初始化前断开连接'), true); });
  return {stop, socket};
}

export function maintainPluginConnection({createQueue, onStop, log = console.log, retryDelayMs = 1000, ...options}) {
  let session;
  let retryTimer;
  let retries = 0;
  let stopped = false;

  function connect() {
    session = connectPlugin({...options, queue: createQueue(), log,
      onReady: () => { retries = 0; },
      onStop: (error, retryable) => {
        session = undefined;
        if (stopped || !retryable || retries >= maxRetries) {
          stopped = true;
          onStop(error);
          return;
        }
        const delay = Math.min(retryDelayMs * 2 ** retries, 10_000);
        retries++;
        options.history?.system('reconnecting');
        log(`${error?.message ?? 'blivechat 已断开'}，${delay / 1000} 秒后重连（${retries}/${maxRetries}）`);
        retryTimer = setTimeout(connect, delay);
      },
    });
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(retryTimer);
    if (session) return session.stop();
    onStop();
  }

  connect();
  return {stop};
}
