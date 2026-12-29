import {userSettings} from './config.js';
import {announcementLanguage, detectLanguage, hasLocalizedAnnouncement} from './voice-selection.js';

// Wire format follows blcsdk/blcsdk/models.py, not the frontend chat protocol.
export const Command = Object.freeze({HEARTBEAT: 0, INIT: 1, ADMIN: 5, TEXT: 50, GIFT: 51, MEMBER: 52, SUPER_CHAT: 53,
  PROFILE: 'BLIVECHAT_SAY_PROFILE',
  FOLLOW: 'BLIVECHAT_SAY_FOLLOW', ENTER: 'BLIVECHAT_SAY_ENTER', LIKE: 'BLIVECHAT_SAY_LIKE', SHARE: 'BLIVECHAT_SAY_SHARE'});

export function cleanText(text, maxLength) {
  // Prevent incoming macOS speech directives from changing voice/rate or pausing the queue.
  const clean = text.replaceAll('[[', '［［').replaceAll(']]', '］］')
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  const characters = Array.from(clean);
  return characters.length > maxLength ? `${characters.slice(0, maxLength).join('')}…` : clean;
}

export function replaceContent(text, defaults, overrides) {
  const readings = overrides ? {...defaults, ...overrides} : defaults;
  const terms = Object.keys(readings).sort((a, b) => b.length - a.length);
  if (!terms.length) return text;
  const pattern = terms.map(term => term.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('|');
  return text.replace(new RegExp(pattern, 'gu'), term => readings[term]);
}

const announcements = {
  zh: {
    text: '{author}说，{content}', superChat: '{author}发送了{price}元的醒目留言，{content}',
    enter: '{author}进入了直播间', follow: '{author}关注了直播间', like: '{author}点赞了直播间',
    share: '{author}分享了直播间',
    gift: '{author}赠送了{num}个{gift}', member: '{author}开通了{guard}',
    ranks: ['大航海', '总督', '提督', '舰长'],
  },
  en: {
    text: '{author} says, {content}', superChat: '{author} sent a {price} yuan Super Chat. {content}',
    follow: '{author} followed the channel', like: '{author} liked the stream',
    share: '{author} shared the stream',
    gift: '{author} sent {gift} times {num}', member: '{author} joined as {guard}',
    ranks: ['a fleet member', 'a governor', 'an admiral', 'a captain'],
  },
  ja: {
    text: '{author}さんが言いました。{content}', superChat: '{author}さんから{price}人民元のスーパーチャットです。{content}',
    enter: '{author}さんが入室しました', follow: '{author}さんがフォローしました', like: '{author}さんがいいねしました',
    share: '{author}さんが配信をシェアしました',
    gift: '{author}さんが{gift}を{num}個贈りました', member: '{author}さんが{guard}になりました',
    ranks: ['艦隊メンバー', '総督', '提督', '艦長'],
  },
  ko: {
    text: '{author} 님의 메시지. {content}', superChat: '{author} 님이 {price}위안의 슈퍼챗을 보냈습니다. {content}',
    enter: '{author} 님이 입장했습니다', follow: '{author} 님이 채널을 팔로우했습니다', like: '{author} 님이 좋아요를 눌렀습니다',
    share: '{author} 님이 방송을 공유했습니다',
    gift: '{author} 님이 {gift} 선물 {num}개를 보냈습니다', member: '{author} 님이 {guard} 등급에 가입했습니다',
    ranks: ['함대원', '총독', '제독', '함장'],
  },
};

const socialEvents = new Map([
  [Command.FOLLOW, 'follow'], [Command.ENTER, 'enter'], [Command.LIKE, 'like'], [Command.SHARE, 'share'],
]);

function biliIdReading(author) {
  const match = /^(?:bili_(\d+)|(\d+)_bili)$/u.exec(author);
  if (!match) return undefined;
  const digits = match[1] ?? match[2];
  return `bili ${digits.slice(-4).split('').join(' ')}`;
}

export function readEvent(message, config) {
  if (!message || typeof message !== 'object' || message.extra?.isFromPlugin) return null;
  if (config.roomIds.length && !config.roomIds.includes(message.extra?.roomId)) return null;
  const data = message.data;
  let event;
  let author;
  let content;
  if (message.cmd === Command.TEXT) {
    if (!Array.isArray(data) || typeof data[4] !== 'string' || !data[4].trim() || data[13] !== 0 || data[6] || data[18]) return null;
    event = 'text';
    author = data[2];
    content = data[4];
  } else if (data && typeof data === 'object' && !Array.isArray(data)) {
    author = data.authorName;
    if (socialEvents.has(message.cmd)) {
      if (typeof author !== 'string' || !author.trim()) return null;
      event = socialEvents.get(message.cmd);
    } else if (message.cmd === Command.SUPER_CHAT && typeof data.content === 'string' && data.content.trim()) {
      event = 'superChat';
      content = data.content;
    } else if (message.cmd === Command.GIFT) {
      event = data.totalCoin > 0 ? 'paidGift' : 'freeGift';
    } else if (message.cmd === Command.MEMBER) {
      event = 'member';
    }
  }
  return event ? {event, author, content} : null;
}

export function formatMessage(message, config) {
  const incoming = readEvent(message, config);
  if (!incoming) return null;
  const {event, author} = incoming;
  let {content} = incoming;
  const data = message.data;
  if (!config.events[event] || config.ignoredUsers.includes(author)) return null;
  if (event === 'enter' && config.ignoredEnterUsers.includes(author)) return null;

  if (event === 'text') {
    const command = /^\/voice(?:\s+([\s\S]*))?$/u.exec(content.trim());
    if (command) {
      if (typeof author !== 'string' || !author.trim()) return null;
      const request = command[1] ?? '';
      if (request.startsWith('@')) {
        if (data[3] !== 3 || !config.ownerRoomId || message.extra?.roomId !== config.ownerRoomId) return null;
        const match = /^@(?:"([^"]+)"|([^"\s]+))\s+(.+)$/u.exec(request);
        if (!match) return null;
        const target = match[1] ?? match[2];
        if (!target.trim()) return null;
        return {author: target, voiceRequest: match[3], ownerRoomId: config.ownerRoomId};
      }
      return {author, voiceRequest: request};
    }
  }

  const viewer = userSettings(config, author);
  const idReading = viewer?.spokenName ? undefined : biliIdReading(author);
  const spokenName = viewer?.spokenName ?? idReading ?? String(author ?? '');
  const nameText = cleanText(spokenName, config.maxLength);
  const nameLanguage = idReading ? undefined : detectLanguage(nameText, {isName: true});
  if (content !== undefined) content = replaceContent(content, config.default.replacements, viewer?.replacements);
  const body = content && cleanText(content, config.maxLength);
  if (event === 'text' && !body) return null;
  const contentLanguage = body ? detectLanguage(body) : undefined;
  const englishEntry = event === 'enter' && nameLanguage === 'en';
  const language = englishEntry ? 'zh' : announcementLanguage(nameLanguage, contentLanguage);
  const chat = event === 'text'
    ? {uid: data[16] || '', roomId: message.extra?.roomId, body, language: contentLanguage ?? language}
    : undefined;
  const announcement = {author, language};
  if (message.extra?.roomId !== undefined) announcement.roomId = message.extra.roomId;
  if (incoming.content !== undefined) announcement.originalContent = incoming.content;
  if (chat) announcement.chat = chat;
  if (chat && viewer?.chatBodyOnly) return {...announcement, text: body, language: chat.language, contentLanguage};

  const phrases = announcements[language] ?? announcements.zh;
  const template = message.cmd === Command.GIFT ? phrases.gift : phrases[event];
  const values = {author: spokenName, content, price: data.price, num: data.num ?? 1, gift: data.giftName,
    guard: phrases.ranks[data.privilegeType] ?? phrases.ranks[0]};
  const render = phrase => cleanText(phrase.replace(/\{(\w+)\}/gu, (_, key) => String(values[key] ?? '')), config.maxLength);
  const text = render(event === 'superChat' && !body ? template.replace(/，?\{content\}$/u, '') : template);
  announcement.text = text;
  if (englishEntry) announcement.autoSelectVoice = true;
  if (contentLanguage && !hasLocalizedAnnouncement(contentLanguage)) {
    // Chat and Super Chat end with {content}. Keep the whole introduction together.
    announcement.contentLanguage = contentLanguage;
    announcement.prefixPart = {text: render(template.slice(0, template.indexOf('{content}')))};
  } else if (idReading) {
    announcement.prefixPart = {text: contentLanguage ? nameText : text};
  } else if (nameLanguage && contentLanguage && nameLanguage !== contentLanguage &&
    nameLanguage !== 'en' && contentLanguage !== 'en' && announcements[nameLanguage] && announcements[contentLanguage]) {
    announcement.prefixPart = {text: nameText, language: nameLanguage};
  }
  return announcement;
}

export function voiceChangeAnnouncement(author, voice, displayName, config) {
  const name = userSettings(config, author)?.spokenName ?? biliIdReading(author) ?? author;
  return {author, voice, text: cleanText(`${name}换成了${displayName}的声音`, config.maxLength)};
}
