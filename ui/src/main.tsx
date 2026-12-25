import {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Check, CircleAlert, FileText, Languages, Monitor, RotateCcw, Save} from 'lucide-react';
import {Masthead, PixelIcon} from './pixels';
import {EventsPanel, RulesPanel, VoicePanel} from './panels';
import {HistoryPanel} from './history';
import {ViewersPanel} from './viewers';
import {audioSettings, errorText, request, toConfig, toDraft, withoutAudioSettings, type AudioSettings, type Draft, type Snapshot,
  type ViewerVoiceState, type Voice} from './settings';
import {LocaleContext, messages, readLocale, setDocumentLocale} from './i18n';
import './style.css';

const pages = ['viewers', 'voice', 'events', 'rules', 'history'] as const;

function App() {
  const [locale, setLocale] = useState(readLocale);
  const t = messages[locale];
  useEffect(() => setDocumentLocale(locale), [locale]);

  const [page, setPage] = useState<typeof pages[number]>(location.hash === '#history' ? 'history' : 'viewers');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [baseline, setBaseline] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{action: 'loadFailed' | 'saveFailed'; cause: Error} | null>(null);
  const [message, setMessage] = useState<'saved' | 'restart' | 'audioSaved' | ''>('');
  const [native, setNative] = useState<Voice[]>([]);
  const [nativeError, setNativeError] = useState<Error | null>(null);
  const [edge, setEdge] = useState<Voice[] | null>(null);
  const [edgeError, setEdgeError] = useState<Error | null>(null);
  const [edgeLoading, setEdgeLoading] = useState(false);
  const [fish, setFish] = useState<Voice[]>([]);
  const [fishError, setFishError] = useState<Error | null>(null);
  const [viewerState, setViewerState] = useState<ViewerVoiceState | null>(null);
  const [viewerError, setViewerError] = useState(false);
  const rulesDirty = Boolean(draft && baseline && JSON.stringify(withoutAudioSettings(draft)) !== JSON.stringify(withoutAudioSettings(baseline)));
  const audioDirty = Boolean(draft && baseline && JSON.stringify(audioSettings(draft)) !== JSON.stringify(audioSettings(baseline)));
  const dirty = rulesDirty || audioDirty;

  function accept(state: Snapshot) {
    const next = toDraft(state.config);
    setSnapshot(state);
    setDraft(next);
    setBaseline(next);
  }

  async function loadSettings() {
    setError(null);
    setMessage('');
    setLoading(true);
    try {
      accept(await request<Snapshot>('settings'));
    } catch (error) {
      setError({action: 'loadFailed', cause: error as Error});
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSettings();
    void request<Voice[]>('voices').then(setNative, setNativeError);
    void request<Voice[]>('voices?source=fish').then(setFish, setFishError);
  }, []);

  useEffect(() => {
    if (page !== 'viewers' || !snapshot) return;
    let stopped = false;
    let timer: number | undefined;
    async function refresh() {
      try {
        const state = await request<ViewerVoiceState>('viewer-state');
        if (!stopped) {
          setViewerState(previous => JSON.stringify(previous) === JSON.stringify(state) ? previous : state);
          setViewerError(false);
        }
      } catch {
        if (!stopped) setViewerError(true);
      } finally {
        if (!stopped) timer = window.setTimeout(refresh, 3000);
      }
    }
    void refresh();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [page, snapshot]);

  useEffect(() => {
    if (!dirty) return;
    function confirmLeave(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', confirmLeave);
    return () => window.removeEventListener('beforeunload', confirmLeave);
  }, [dirty]);

  function reload() {
    if (!dirty || window.confirm(t.confirmReload)) void loadSettings();
  }

  function change(update: Partial<Draft>) {
    setDraft(current => current && {...current, ...update});
    setMessage('');
  }

  async function loadEdge() {
    setEdgeLoading(true);
    setEdgeError(null);
    try {
      setEdge(await request<Voice[]>('voices?source=edge'));
    } catch (error) {
      setEdgeError(error as Error);
    } finally {
      setEdgeLoading(false);
    }
  }

  useEffect(() => {
    if (!snapshot || edge !== null || edgeLoading || edgeError) return;
    const {default: speech, users} = snapshot.config;
    if ([speech, ...Object.values(users), ...Object.values(viewerState ?? {})].some(settings => settings.voice?.startsWith('edge:'))) void loadEdge();
  }, [snapshot, viewerState, edge, edgeLoading, edgeError]);

  async function save() {
    if (!draft || !snapshot || saving) return;
    setError(null);
    setMessage('');
    setSaving(true);
    try {
      const {viewerState, ...saved} = await request<Snapshot & {viewerState: ViewerVoiceState}>('settings', 'PUT', {
        config: withoutAudioSettings(toConfig(draft)), revision: snapshot.revision, voiceChanges: draft.voiceChanges,
      });
      setViewerState(viewerState);
      if (audioDirty) {
        saved.audioRevision = snapshot.audioRevision;
        saved.config.fishAudioVoices = snapshot.config.fishAudioVoices;
        saved.config.default.playbackGains = snapshot.config.default.playbackGains;
      }
      accept(saved);
      if (audioDirty) {
        setDraft(current => current && {...current, fishAudioVoices: draft.fishAudioVoices,
          default: {...current.default, playbackGains: draft.default.playbackGains}});
      }
      setMessage(saved.config.followWebFallback === snapshot.config.followWebFallback ? 'saved' : 'restart');
    } catch (error) {
      setError({action: 'saveFailed', cause: error as Error});
    } finally {
      setSaving(false);
    }
  }

  async function saveAudio() {
    if (!draft || !snapshot || saving) return;
    setError(null);
    setMessage('');
    setSaving(true);
    try {
      const {fishAudioVoices, playbackGains, revision} = await request<AudioSettings>('audio-settings', 'PUT', {
        ...audioSettings(draft), revision: snapshot.audioRevision,
      });
      function update<T extends Draft | Snapshot['config']>(config: T): T {
        return {...config, fishAudioVoices, default: {...config.default, playbackGains}};
      }
      setSnapshot({...snapshot, config: update(snapshot.config), audioRevision: revision});
      setBaseline(current => current && update(current));
      setDraft(current => current && update(current));
      setMessage('audioSaved');
    } catch (error) {
      setError({action: 'saveFailed', cause: error as Error});
    } finally {
      setSaving(false);
    }
  }

  const savedFish = Object.entries(draft?.fishAudioVoices ?? {}).map(([id, name]) => ({
    name: `fish:${id}`, displayName: name || `Fish Audio · ${id}`,
  }));
  const voices = {native, edge, fish: [...fish, ...savedFish], edgeLoading, loadEdge,
    nativeError: errorText(nativeError, locale), edgeError: errorText(edgeError, locale), fishError: errorText(fishError, locale)};
  const platform = snapshot?.platform === 'win32' ? 'Windows' : 'macOS';
  const status = loading ? t.loading : saving ? t.saving : dirty ? t.dirty : snapshot ? t.loaded : t.notLoaded;

  return <div className={page === 'viewers' ? 'app-shell managing' : 'app-shell'}>
    <Masthead />
    <header className="toolbar">
      <nav aria-label={t.pages}>
        {pages.map(item => <button type="button" key={item} aria-current={page === item ? 'page' : undefined} onClick={() => {
          setPage(item);
          history.replaceState(null, '', item === 'history' ? '#history' : location.pathname + location.search);
        }}>
          <PixelIcon name={item} /><span>{t[item]}</span>
        </button>)}
      </nav>
      <div className="toolbar-actions">
        <div className="sync-state" role="status" title={status}><span className={dirty ? 'status-dot dirty' : 'status-dot'} /><span>{status}</span></div>
        <label className="language-picker" title={t.language}>
          <Languages size={16} aria-hidden="true" />
          <select aria-label={t.language} value={locale} onChange={event => setLocale(event.target.value === 'zh-CN' ? 'zh-CN' : 'en')}>
            <option lang="en" value="en">English</option>
            <option lang="zh-CN" value="zh-CN">简体中文</option>
          </select>
        </label>
        <button type="button" className="button reload" title={t.reload} aria-label={t.reload} onClick={reload} disabled={loading || saving}><RotateCcw size={16} /></button>
        <button type="button" className="button primary" disabled={!rulesDirty || saving || loading} onClick={save}><Save size={17} />{t.save}</button>
        {(page === 'voice' || audioDirty) && <button type="button" className="button primary" disabled={!audioDirty || saving || loading}
          onClick={saveAudio}><Save size={17} />{t.saveAudio}</button>}
      </div>
    </header>
    <main className="content">
      <h1 className="sr-only">{t[page]}</h1>
      {error && <div className="notice error" role="alert"><CircleAlert size={18} />{t[error.action]} · {errorText(error.cause, locale)}</div>}
      {message && <div className="notice" role="status"><Check size={18} />{t[message]}</div>}
      {page === 'history' && <LocaleContext value={locale}><HistoryPanel /></LocaleContext>}
      {draft && snapshot && baseline && <LocaleContext value={locale}><fieldset className="panels" disabled={saving || loading} aria-label={t.settings}>
        {page === 'voice' && <VoicePanel draft={draft} change={change} platform={snapshot.platform} voices={voices} />}
        {page === 'events' && <EventsPanel draft={draft} change={change} />}
        {page === 'rules' && <RulesPanel draft={draft} change={change} />}
        <div className="viewer-page" hidden={page !== 'viewers'}>
          <ViewersPanel visible={page === 'viewers'} draft={draft} change={change} voices={voices} baseline={baseline} platform={snapshot.platform}
            viewerState={viewerState} viewerError={viewerError ? t.viewerError : ''} />
        </div>
      </fieldset></LocaleContext>}
      {snapshot && <footer className="config-path"><Monitor size={14} /><span>{t.local(platform)}</span><FileText size={14} /><code title={snapshot.path}>{snapshot.path}</code></footer>}
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
