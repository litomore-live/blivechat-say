import {cloudSources} from './providers.js';
import {LocalizedError} from './localized-error.js';

function sameChatSpeaker(current, previous) {
  return Boolean(current.chat && previous?.chat && (current.chat.uid || current.author)
    && current.chat.uid === previous.chat.uid && current.author === previous.author && current.chat.roomId === previous.chat.roomId);
}

function isRepeat(current, previous) {
  if (current.text !== previous?.text) return false;
  if (!current.chat && !previous.chat) return current.author === previous.author;
  return sameChatSpeaker(current, previous) && current.chat.body === previous.chat.body;
}

// Keep a slow provider from occupying all synthesis slots.
const maxPerSource = 2;

export class SpeechQueue {
  constructor({speak, plan = item => ({play: () => speak(item)}), cancel, maxQueueSize, maxAgeSeconds,
    onError = console.error, now = Date.now}) {
    Object.assign(this, {plan, cancel, maxQueueSize, maxAgeSeconds, onError, now});
    this.pending = [];
    this.preparing = new Map();
    this.lastSpoken = null;
    this.playing = null;
    this.stopped = false;
  }

  enqueue(announcement, {allowRepeat = false} = {}) {
    if (this.stopped || (!allowRepeat && isRepeat(announcement, this.pending.at(-1)?.announcement))) return;
    this.pending.push({announcement, allowRepeat, createdAt: this.now()});
    this.drain();
  }

  updateLimits({maxQueueSize, maxAgeSeconds, fishAudioEnabled, enabledProviders}) {
    Object.assign(this, {maxQueueSize, maxAgeSeconds});
    const disabled = new Set(enabledProviders ? cloudSources.filter(id => !enabledProviders.includes(id)) : []);
    if (fishAudioEnabled === false) disabled.add('fish');
    for (const item of this.pending) {
      if (!item.sources?.some(id => disabled.has(id))) continue;
      item.ready = undefined;
      item.controller?.abort();
    }
    this.drain();
  }

  remove(item) {
    const index = this.pending.indexOf(item);
    if (index !== -1) this.pending.splice(index, 1);
    item.controller?.abort();
  }

  drain() {
    if (this.stopped) return;
    while (this.pending.length > this.maxQueueSize) this.remove(this.pending[0]);

    // Keep pending items in arrival order. Only an actual playback owns the speaker.
    for (const item of [...this.pending]) {
      const {announcement, allowRepeat, createdAt} = item;
      if (this.now() - createdAt > this.maxAgeSeconds * 1000) {
        this.remove(item);
        this.onError(new LocalizedError(`Queue wait exceeded ${this.maxAgeSeconds} s.`,
          `播报队列等待超时（${this.maxAgeSeconds} 秒）`), announcement);
        continue;
      }
      const previous = this.playing ?? this.lastSpoken;
      if (!allowRepeat && isRepeat(announcement, previous)) {
        if (!this.playing) this.remove(item);
        continue;
      }
      if (item.controller || (this.playing && item.ready)) continue;
      try {
        // Another viewer may have spoken during synthesis. Recheck the introduction
        // and current voice before using prepared audio.
        const playback = sameChatSpeaker(announcement, previous)
          ? {...announcement, text: announcement.chat.body, language: announcement.chat.language, prefixPart: undefined}
          : announcement;
        const plan = this.plan(playback);
        if (plan.prepare && (!item.ready || item.ready.key !== plan.key)) {
          if (this.canPrepare(plan)) void this.prepare(item, plan);
        } else if (!this.playing) {
          this.remove(item);
          void this.play(announcement, plan, plan.prepare ? item.ready : undefined);
        }
      } catch (error) {
        this.remove(item);
        this.onError(error, announcement);
      }
    }
  }

  canPrepare(plan) {
    return plan.sources.every(source =>
      [...this.preparing.values()].filter(sources => sources.includes(source)).length < maxPerSource);
  }

  async prepare(item, plan) {
    const controller = new AbortController();
    item.controller = controller;
    item.sources = plan.sources;
    const task = Promise.try(plan.prepare, controller.signal);
    this.preparing.set(task, plan.sources);
    try {
      const audio = await task;
      if (!controller.signal.aborted) item.ready = {key: plan.key, audio};
    } catch (error) {
      if (!controller.signal.aborted) {
        this.remove(item);
        this.onError(error, item.announcement);
      }
    } finally {
      this.preparing.delete(task);
      item.controller = undefined;
      this.drain();
    }
  }

  async play(announcement, plan, ready) {
    this.playing = announcement;
    try {
      await Promise.try(plan.play, plan.prepare ? ready.audio : undefined);
      this.lastSpoken = announcement;
    } catch (error) {
      if (!this.stopped) this.onError(error, announcement);
    } finally {
      this.playing = null;
      this.drain();
    }
  }

  async stop() {
    if (this.stopped) return;
    this.stopped = true;
    for (const item of this.pending) item.controller?.abort();
    this.pending.length = 0;
    if (this.playing || this.preparing.size) {
      await Promise.all([this.cancel?.(), Promise.allSettled(this.preparing.keys())]);
    }
  }
}
