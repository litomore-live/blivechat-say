import WebSocket from 'ws';
import {giftMode} from './config.js';
import {Command, formatMessage, parseMessage} from './messages.js';

const maxRetries = 8;

export function connectPlugin({port, token, config, getConfig = () => config, configPath = '所使用的 config.json', queue, log = console.log, onStop = () => {}, onReady = () => {}, heartbeatMs = 30_000, timeoutMs = 35_000, initTimeoutMs = 10_000,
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
  let heartbeat;
  let receiveTimeout;
  const pendingGifts = new Map();
  const initTimeout = setTimeout(() => stop(new Error('等待 BLC_INIT 超时'), true), initTimeoutMs);

  function enqueueGift(message, count, config, parsed) {
    const announcement = formatMessage({...message, data: {...message.data, num: count}}, config, parsed);
    if (announcement) queue.enqueue(announcement, {allowRepeat: true, repeatCount: announcement.repeatCount});
  }

  function flushGift(key) {
    const {message, count, timer} = pendingGifts.get(key);
    clearTimeout(timer);
    pendingGifts.delete(key);
    enqueueGift(message, count, getConfig());
  }

  function handleGift(message, parsed, config) {
    const {data, extra} = message;
    const quantity = typeof data.num === 'string' ? Number(data.num) : (data.num ?? 1);
    if (!Number.isSafeInteger(quantity) || quantity < 1) return;
    const room = extra?.roomId ?? extra?.roomKey;
    const key = JSON.stringify([room, data.uid || '', data.authorName, data.giftId || 0, data.giftName, parsed.event]);
    if (giftMode(config, data.giftName) === 'individual') {
      if (pendingGifts.has(key)) flushGift(key);
      enqueueGift(message, quantity, config, parsed);
      return;
    }
    const previous = pendingGifts.get(key);
    const count = (previous?.count ?? 0) + quantity;
    clearTimeout(previous?.timer);
    const timer = setTimeout(() => flushGift(key), config.giftMergeWindowSeconds * 1000);
    pendingGifts.set(key, {message, count, timer});
  }

  function stop(error, retryable = false) {
    if (stopped) return;
    stopped = true;
    clearTimeout(initTimeout);
    clearTimeout(receiveTimeout);
    clearInterval(heartbeat);
    for (const {timer} of pendingGifts.values()) clearTimeout(timer);
    pendingGifts.clear();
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
      log(`已连接 blivechat ${message.data.blcVersion}，语音播报已就绪`);
      return;
    }
    if (message?.cmd === Command.ADMIN) {
      log(`请编辑 ${configPath}，保存后自动加载；followWebFallback 的修改需重启宿主`);
      log('礼物播报设置 mergeGiftBursts：true 合并同种礼物连送，false 每个礼物感谢一次（送 3 个就读 3 遍）');
      log('giftModes 可按礼物名指定 merged 或 individual；giftMergeWindowSeconds 设置合并等待秒数（默认 2）');
      log('giftTemplates 可分别设置 merged 和 individual 感谢词，支持 {author}、{gift}、{num}。试听：npm start -- --test-gift 辣条 --author 小明 --count 3');
      return;
    }
    const config = getConfig();
    const parsed = parseMessage(message, config);
    if (!parsed) return;
    if (message.cmd === Command.GIFT) {
      handleGift(message, parsed, config);
      return;
    }
    const announcement = formatMessage(message, config, parsed);
    if (announcement) {
      queue.enqueue(announcement);
      if ([Command.FOLLOW, Command.ENTER, Command.LIKE].includes(message.cmd)) {
        const label = {[Command.FOLLOW]: '关注', [Command.ENTER]: '进场', [Command.LIKE]: '点赞'}[message.cmd];
        socket.send(JSON.stringify({cmd: 30, data: {level: 20, msg: `${label}事件已接收并加入语音队列`}}));
      }
    }
  });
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
