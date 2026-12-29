import type {Draft, ViewerVoiceState} from './settings';

const collator = new Intl.Collator('zh-CN', {numeric: true});
export const filters = ['all', 'configured', 'ignored', 'unsaved'] as const;
export type Filter = typeof filters[number];

function lookup<T>(items: Record<string, T>, name: string) {
  return Object.hasOwn(items, name) ? items[name] : undefined;
}

export function viewerList(draft: Draft, baseline: Draft, state: ViewerVoiceState | null, label: (voice: string) => string) {
  const ignored = new Set(draft.ignoredUsers);
  const enter = new Set(draft.ignoredEnterUsers);
  const savedIgnored = new Set(baseline.ignoredUsers);
  const savedEnter = new Set(baseline.ignoredEnterUsers);
  // Keep pending removals available for review until the save completes.
  const names = new Set([...Object.keys(draft.users), ...Object.keys(state ?? {}), ...Object.keys(draft.voiceChanges), ...ignored, ...enter,
    ...Object.keys(baseline.users), ...savedIgnored, ...savedEnter]);
  const labels = new Map<string, string>();
  return [...names].sort(collator.compare).map(name => {
    const user = lookup(draft.users, name);
    const saved = lookup(baseline.users, name);
    const live = state ? lookup(state, name) : undefined;
    const pending = lookup(draft.voiceChanges, name);
    const personalVoice = user?.voice ?? (pending ? pending.voice : live?.voice) ?? '';
    const voice = personalVoice || draft.default.voice;
    if (!labels.has(voice)) labels.set(voice, label(voice));
    const voiceName = labels.get(voice)!;
    const ignoreAll = ignored.has(name);
    const ignoreEnter = enter.has(name);
    const changed = Boolean(pending) || (user !== saved && JSON.stringify(user) !== JSON.stringify(saved))
      || ignoreAll !== savedIgnored.has(name) || ignoreEnter !== savedEnter.has(name);
    return {name, user, live, saved, personalVoice, voice, voiceName, ignoreAll, ignoreEnter, changed};
  });
}

export type Viewer = ReturnType<typeof viewerList>[number];

export function activeViewer(viewers: Viewer[], selected: string, state: ViewerVoiceState | null) {
  // A manual choice can precede the first response. Only auto-select from the merged list.
  return viewers.find(row => row.name === selected) ?? (state === null ? undefined : viewers[0]);
}

export function editViewerVoice(draft: Draft, {name, user, saved, live}: Viewer, voice: string, locked: boolean) {
  let users = draft.users;
  let voiceChanges = draft.voiceChanges;
  // Only locks belong in the JSON rules. Keep live edits separate from the polling results.
  if (locked && voice) users = {...users, [name]: {...user, voice}};
  else if (user?.voice) {
    const {voice: lock, ...rest} = user;
    users = {...users};
    if (!saved && live && !Object.keys(rest).length) delete users[name];
    else users[name] = rest;
  }
  const previous = live?.voice ?? null;
  if (!locked && (voice || null) !== previous) voiceChanges = {...voiceChanges, [name]: {voice: voice || null, previous}};
  else if (Object.hasOwn(voiceChanges, name)) {
    voiceChanges = {...voiceChanges};
    delete voiceChanges[name];
  }
  return {users, voiceChanges};
}

export function filterViewers(viewers: Viewer[], filter: Filter, search: string) {
  const query = search.trim().toLowerCase();
  return viewers.filter(({name, user, voice, voiceName, ignoreAll, ignoreEnter, changed}) => {
    if (filter === 'configured' && !user) return false;
    if (filter === 'ignored' && !ignoreAll && !ignoreEnter) return false;
    if (filter === 'unsaved' && !changed) return false;
    return !query || [name, user?.spokenName, voiceName, voice].some(value => value?.toLowerCase().includes(query));
  });
}
