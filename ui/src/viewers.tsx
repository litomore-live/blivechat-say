import {memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent} from 'react';
import {ArrowLeft, ExternalLink, Headphones, LocateFixed, LockKeyhole, Plus, Search, Trash2, VolumeX, X} from 'lucide-react';
import {CopyName} from './copy-name';
import {Avatar, PixelIcon} from './pixels';
import {useMessages} from './i18n';
import {displayVoice, Field, NumberField, ReplacementEditor, Switch, VoicePicker, type VoiceOptions} from './fields';
import {PreviewForm, usePreview, type PanelProps} from './panels';
import {isDemo, request, type Draft, type Snapshot, type ViewerDraft, type ViewerVoiceState} from './settings';
import {activeViewer, editViewerVoice, filters, filterViewers, viewerList, type Filter, type Viewer} from './viewer-list';

type Props = PanelProps & {
  visible: boolean;
  baseline: Draft;
  voices: VoiceOptions;
  platform: Snapshot['platform'];
  viewerState: ViewerVoiceState | null;
  viewerError: string;
};

type Profile = {uid: string | null; avatar: string | null};
const validUid = /^[1-9]\d{0,19}$/u;

function useProfiles(viewers: Viewer[], visible: boolean) {
  const [profiles, setProfiles] = useState(new Map<string, Profile>());
  const names = JSON.stringify(viewers.map(row => row.name));
  useEffect(() => {
    if (isDemo || !visible || names === '[]') return;
    let stopped = false;
    let timer: number;
    async function load() {
      try {
        const result = await request<Record<string, Profile>>('viewer-profiles', 'POST', {names: JSON.parse(names)});
        if (!stopped) setProfiles(new Map(Object.entries(result)));
      } catch {
        // Keep the last successful lookup when the plugin is reconnecting.
      } finally {
        if (!stopped) timer = window.setTimeout(load, 5000);
      }
    }
    void load();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [names, visible]);
  return profiles;
}

function pictureSource(row: Viewer, profile?: Profile) {
  if (isDemo) return '';
  const manual = row.saved?.bilibiliUid;
  if (manual && (!profile?.avatar || (profile.uid && profile.uid !== manual))) {
    return '/api/viewer-avatar?' + new URLSearchParams({name: row.name, uid: manual});
  }
  return profile?.avatar ? '/api/viewer-avatar?' + new URLSearchParams({name: row.name, v: profile.avatar}) : '';
}

function ViewerAvatar({name, uid, src}: {name: string; uid?: string | null; src: string}) {
  const t = useMessages();
  const [failed, setFailed] = useState('');
  const picture = src && failed !== src
    ? <img className="viewer-avatar" src={src} loading="lazy" alt="" onError={() => setFailed(src)} />
    : <Avatar name={name} />;
  if (isDemo || !uid || !validUid.test(uid)) return picture;
  return <a className="viewer-profile" href={`https://space.bilibili.com/${uid}`} target="_blank" rel="noopener noreferrer"
    title={t.profileLink(name)} aria-label={t.profileLink(name)}>
    {picture}<ExternalLink size={13} aria-hidden="true" />
  </a>;
}

export function ViewersPanel(props: Props) {
  const t = useMessages();
  const {draft, change, baseline, voices, viewerState, viewerError} = props;
  const [selected, select] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [adding, setAdding] = useState(false);
  const [detail, setDetail] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const locating = useRef(false);
  const viewers = useMemo(() => viewerList(draft, baseline, viewerState, voice => displayVoice(voice, voices, t.systemVoice)),
    [draft, baseline, viewerState, voices, t]);
  const profiles = useProfiles(viewers, props.visible);
  const visible = filterViewers(viewers, filter, query);
  const active = activeViewer(viewers, selected, viewerState);
  const name = active?.name ?? '';
  const exists = viewers.some(row => row.name === query);
  const changed = viewers.filter(row => row.changed).length;

  useEffect(() => {
    if (selected !== name) {
      select(name);
      if (selected) setDetail(false);
    }
  }, [name, selected]);

  useLayoutEffect(() => {
    if (locating.current) {
      list.current?.querySelector('button[aria-pressed=true]')?.scrollIntoView({block: 'nearest'});
      locating.current = false;
    } else if (list.current) list.current.scrollTop = 0;
  }, [filter, query, adding]);

  const choose = useCallback((value: string) => {
    select(value);
    setDetail(true);
  }, []);

  useLayoutEffect(() => {
    if (detail && back.current?.offsetWidth) back.current.focus({preventScroll: true});
  }, [detail]);

  function locate() {
    if (!active) return;
    setDetail(false);
    if (!visible.includes(active)) {
      locating.current = true;
      setQuery('');
      setFilter('all');
    } else {
      list.current?.querySelector('button[aria-pressed=true]')?.scrollIntoView({block: 'nearest'});
    }
  }

  function toggleAdd() {
    setAdding(!adding);
    input.current?.focus();
  }

  function add() {
    if (!query.trim()) return;
    if (!exists) change({users: {...draft.users, [query]: {}}});
    locating.current = true;
    setAdding(false);
    setQuery('');
    setFilter('all');
    choose(query);
  }

  function navigate(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || adding || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    const buttons = Array.from(list.current?.querySelectorAll<HTMLButtonElement>('button[aria-pressed]') ?? []);
    const index = buttons.findIndex(button => button.parentElement?.contains(event.target as Node));
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? buttons[index + 1] : index < 0 ? buttons.at(-1) : buttons[index - 1];
      (next ?? (index === 0 ? input.current : null))?.focus();
    } else if (event.key === 'Enter' && event.target === input.current && visible.length) {
      event.preventDefault();
      const match = visible.find(row => row.name === query) ?? visible[0];
      choose(match.name);
      buttons[visible.indexOf(match)]?.scrollIntoView({block: 'nearest'});
    }
  }

  return <div className={detail && active ? 'viewers-grid show-detail' : 'viewers-grid'}>
    <section className="directory" aria-label={t.directory} onKeyDown={navigate}>
      <div className="directory-tools">
        <div className="directory-title">
          <h2><PixelIcon name="viewers" />{t.directory} <span aria-live="polite">{visible.length !== viewers.length && `${visible.length} / `}{t.viewerCount(viewers.length)}</span></h2>
          <button type="button" className="button button-small" onClick={toggleAdd}>
            {adding ? <><X size={16} />{t.cancel}</> : <><Plus size={16} />{t.add}</>}
          </button>
        </div>
        <form className="viewer-search" onSubmit={event => {event.preventDefault(); if (adding) add();}}>
          {!adding && <Search size={16} />}
          <input type={adding ? 'text' : 'search'} ref={input} value={query} onChange={event => setQuery(event.target.value)}
            placeholder={adding ? t.enterName : t.search} aria-label={adding ? t.viewerName : t.search} />
          {adding && <button className="button button-small" disabled={!query.trim()}>{exists ? t.select : t.add}</button>}
        </form>
        <div className="viewer-filters" role="group" aria-label={t.filter}>
          {filters.map(item => <button key={item} type="button" aria-pressed={filter === item} onClick={() => setFilter(item)}>
            {t[item]}{item === 'unsaved' && changed > 0 && <span> {changed}</span>}
          </button>)}
        </div>
        {viewerError && <p className="field-error" role="alert">{viewerError}</p>}
      </div>
      <ul className="viewer-list" ref={list}>
        {visible.map(row => <ViewerRow key={row.name} name={row.name} selected={row === active} changed={row.changed}
          uid={row.user?.bilibiliUid ?? profiles.get(row.name)?.uid} src={pictureSource(row, profiles.get(row.name))}
          voice={row.voiceName} locked={Boolean(row.user?.voice)} choose={choose}
          muted={row.ignoreAll ? t.ignored : row.ignoreEnter ? t.ignoreEntry : row.user?.playbackGain === 0 ? t.muted : ''} />)}
        {!visible.length && <li className="list-empty">
          {query ? t.noMatches : filter === 'unsaved' ? t.noChanges : filter !== 'all' ? t.emptyFilter
            : viewerState || viewerError ? t.emptyList : t.loadingViewers}
          {!adding && query.trim() && <button type="button" className="text-button" onClick={add}>
            {exists ? t.findViewer : t.addViewer}
          </button>}
        </li>}
      </ul>
    </section>
    <section className="viewer-editor" aria-label={t.viewerSettings}>
      <button type="button" ref={back} className="text-button viewer-back" onClick={() => setDetail(false)}><ArrowLeft size={16} />{t.back}</button>
      {active ? <ViewerEditor profile={profiles.get(name)} key={name} {...props} row={active} locate={locate} /> :
        <div className="viewer-empty">
          <h2>{t.viewerSettings}</h2>
          <p>{viewerState === null ? viewerError || t.loadingViewers : t.emptyViewer}</p>
          {viewerState !== null && !adding && <button type="button" className="button primary" onClick={toggleAdd}><Plus size={16} />{t.add}</button>}
        </div>}
    </section>
  </div>;
}

const ViewerRow = memo(function ViewerRow({name, selected, changed, voice, locked, muted, choose, uid, src}: {
  uid?: string | null; src: string;
  name: string; selected: boolean; changed: boolean; voice: string; locked: boolean; muted: string; choose: (name: string) => void;
}) {
  const t = useMessages();
  return <li className="viewer-row">
    <ViewerAvatar name={name} uid={uid} src={src} />
    <button className="row-name" type="button" aria-pressed={selected} onClick={() => choose(name)} title={`${name} · ${voice}`}>
      {name}
    </button>
    <CopyName name={name} />
    {changed && <span className="status-dot dirty" aria-label={t.unsaved} role="img" />}
    <span className={muted ? 'row-voice muted' : 'row-voice'}>
      {muted ? <VolumeX size={14} /> : locked && <LockKeyhole size={13} aria-label={t.locked} />}
      <span>{muted || voice}</span>
    </span>
  </li>;
});

function ViewerEditor({row, profile, draft, baseline, voices, change, viewerState, viewerError, platform, locate}: Props & {row: Viewer; profile?: Profile; locate: () => void}) {
  const t = useMessages();
  const {name, user, saved, live, personalVoice, ignoreAll, ignoreEnter} = row;
  const preview = usePreview(draft, {name, voice: row.voice, playbackGain: user?.playbackGain});
  const waiting = viewerError ? t.unavailable : t.loading;
  const current = saved?.voice || viewerState ? displayVoice(saved?.voice ?? live?.voice ?? baseline.default.voice, voices, t.systemVoice) : waiting;
  const limit = live?.limit ?? saved?.dailyVoiceChangeLimit ?? baseline.default.dailyVoiceChangeLimit;
  const gain = user?.playbackGain ?? 1;

  function update(settings: Partial<ViewerDraft>) {
    change({users: {...draft.users, [name]: {...user, ...settings}}});
  }

  function remove() {
    const users = {...draft.users};
    const voiceChanges = {...draft.voiceChanges};
    delete users[name];
    delete voiceChanges[name];
    change({users, voiceChanges});
  }

  function ignore(key: 'ignoredUsers' | 'ignoredEnterUsers', checked: boolean) {
    const next = new Set(draft[key]);
    if (checked) next.add(name);
    else next.delete(name);
    // Restore the original order when toggling back, so a reverted edit stays clean.
    const saved = baseline[key].filter(item => next.delete(item));
    change({[key]: [...saved, ...next]});
  }

  return <>
    <header className="viewer-heading">
      <ViewerAvatar name={name} uid={user?.bilibiliUid ?? profile?.uid} src={pictureSource(row, profile)} />
      <div className="viewer-identity" aria-live="polite">
        <div className="viewer-title">
          <h2>{name}</h2><CopyName name={name} />
          {row.changed && <small>{saved && !user ? t.pendingRemoval : t.unsaved}</small>}
        </div>
        <div className="hint">{t.currentVoice(current, Boolean(saved?.voice))}
          <span>{t.today(viewerState ? `${live?.usedToday ?? 0} / ${limit}` : waiting)}</span></div>
      </div>
      <button type="button" className="text-button locate" onClick={locate}><LocateFixed size={16} />{t.locate}</button>
    </header>
    <div className="viewer-fields">
      <details className="profile-settings">
        <summary>{t.profileSettings} <span>{user?.bilibiliUid || profile?.uid ? `UID ${user?.bilibiliUid || profile?.uid}` : t.profileUnknown}</span></summary>
        <Field label={t.profileUid} hint={t.profileHint}>
          <input type="text" value={user?.bilibiliUid ?? ''} placeholder={profile?.uid || 'https://space.bilibili.com/…'}
            onChange={event => {
              const value = event.target.value.trim();
              const match = /^https?:\/\/space\.bilibili\.com\/(\d+)(?:[/?#].*)?$/iu.exec(value);
              update({bilibiliUid: match?.[1] ?? (value || undefined)});
            }} />
        </Field>
        {user?.bilibiliUid && !validUid.test(user.bilibiliUid) && <p className="field-error" role="alert">{t.profileInvalid}</p>}
      </details>
      <section>
        <h3><PixelIcon name="voice" />{t.voiceVolume}</h3>
        <div className="field-grid">
          <VoicePicker label={t.personalVoice} empty={t.useDefault} value={personalVoice} voices={voices}
            onChange={voice => change(editViewerVoice(draft, row, voice, Boolean(user?.voice && voice)))} />
          <div className="field">
            <label className="field-label" htmlFor="viewer-gain">{t.gain}</label>
            <span className="viewer-gain">
              <input type="range" aria-label={t.adjustGain} min={0} max={2} step={0.05} value={gain}
                style={{backgroundSize: `${gain * 50}% 100%`}}
                onChange={event => update({playbackGain: event.target.valueAsNumber})} />
              <input type="number" id="viewer-gain" min={0} max={2} step="any" placeholder="1" value={user?.playbackGain ?? ''}
                onChange={event => update({playbackGain: event.target.value === '' ? undefined : event.target.valueAsNumber})} />
            </span>
            <span className="hint">{platform === 'win32' ? t.winGainHint : t.macGainHint}</span>
          </div>
          <Field label={t.spokenName}><input value={user?.spokenName ?? ''} placeholder={t.originalName} onChange={event => update({spokenName: event.target.value || undefined})} /></Field>
          <NumberField label={t.dailyLimit} value={user?.dailyVoiceChangeLimit ?? null} min={0}
            placeholder={t.inheritLimit(draft.default.dailyVoiceChangeLimit)} onChange={value => update({dailyVoiceChangeLimit: value ?? undefined})} />
        </div>
        <Switch label={t.lock} checked={Boolean(user?.voice)} disabled={!personalVoice}
          hint={user?.voice ? t.lockedHint : t.unlockedHint}
          onChange={locked => change(editViewerVoice(draft, row, personalVoice, locked))} />
        {user?.playbackGain === 0 ? <p className="viewer-preview hint">{t.mutedHint}</p>
          : (user?.voice || viewerState) && <details className="viewer-preview">
            <summary className="text-button"><Headphones size={16} />{t.previewVolume}</summary>
            <PreviewForm preview={preview} />
          </details>}
      </section>
      <section>
        <h3><PixelIcon name="events" />{t.preferences}</h3>
        <Switch label={t.bodyOnly} hint={t.bodyOnlyHint}
          checked={user?.chatBodyOnly ?? false} onChange={chatBodyOnly => update({chatBodyOnly})} />
        <Switch label={t.ignoreArrivals} checked={ignoreEnter} disabled={ignoreAll} onChange={checked => ignore('ignoredEnterUsers', checked)} />
        <Switch label={t.ignoreAll} checked={ignoreAll} onChange={checked => ignore('ignoredUsers', checked)} />
      </section>
      <details>
        <summary>{t.customReadings(user?.replacements?.length ?? 0)}</summary>
        <ReplacementEditor items={user?.replacements ?? []} onChange={replacements => update({replacements})} />
      </details>
      {user && <button type="button" className="text-button danger" onClick={remove}><Trash2 size={16} />{t.removeRules}</button>}
    </div>
  </>;
}
