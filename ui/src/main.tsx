import {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Check, ChevronDown, CircleAlert, ExternalLink, FileText, Languages, Monitor, RotateCcw, Save} from 'lucide-react';
import {Masthead, PixelIcon} from './pixels';
import {EventsPanel, RulesPanel, VoicePanel} from './panels';
import {ServicesPanel} from './services';
import {HistoryPanel} from './history';
import {ViewersPanel} from './viewers';
import {audioSettings, errorText, isDemo, request, settingsUpdate, toDraft, withoutAudioSettings, type Draft, type Snapshot,
  type ViewerVoiceState, type Voice} from './settings';
import {LocaleContext, messages, readLocale, setDocumentLocale} from './i18n';
import './style.css';

const pages = ['viewers', 'voice', 'services', 'events', 'rules', 'history'] as const;

function App() {
  const [locale, setLocale] = useState(readLocale);
  const t = messages[locale];
  useEffect(() => setDocumentLocale(locale), [locale]);

  const [page, setPage] = useState<typeof pages[number]>(pages.find(item => '#' + item === location.hash) ?? 'viewers');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [baseline, setBaseline] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{action: 'loadFailed' | 'saveFailed'; cause: Error} | null>(null);
  const [message, setMessage] = useState<'saved' | 'restart' | 'fishOn' | 'fishOff' | ''>('');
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
        if (!stopped && !isDemo) timer = window.setTimeout(refresh, 3000);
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
    if (!draft || !snapshot || !dirty || saving) return;
    setError(null);
    setMessage('');
    setSaving(true);
    try {
      const update = settingsUpdate(draft, snapshot, audioDirty);
      const {viewerState, ...saved} = await request<Snapshot & {viewerState: ViewerVoiceState}>('settings', 'PUT', update);
      setViewerState(viewerState);
      accept(saved);
      setMessage(saved.config.followWebFallback === snapshot.config.followWebFallback ? 'saved' : 'restart');
    } catch (error) {
      setError({action: 'saveFailed', cause: error as Error});
    } finally {
      setSaving(false);
    }
  }

  async function toggleFish(fishAudioEnabled: boolean) {
    if (!snapshot || saving) return;
    setError(null);
    setMessage('');
    setSaving(true);
    try {
      const {revision} = await request<{revision: string}>('fish-audio', 'PUT', {
        enabled: fishAudioEnabled, revision: snapshot.revision,
      });
      setSnapshot({...snapshot, revision, config: {...snapshot.config, fishAudioEnabled}});
      setBaseline(current => current && {...current, fishAudioEnabled});
      setDraft(current => current && {...current, fishAudioEnabled});
      setMessage(fishAudioEnabled ? 'fishOn' : 'fishOff');
    } catch (error) {
      setError({action: 'saveFailed', cause: error as Error});
    } finally {
      setSaving(false);
    }
  }

  const savedFish = Object.entries(draft?.fishAudioVoices ?? {}).map(([id, name]) => ({
    name: `fish:${id}`, displayName: name || `Fish Audio · ${id}`,
  }));
  const providers = (snapshot?.providers ?? []).map(item => {
    const custom = (draft?.customProviderVoices ?? []).filter(key => key.startsWith(item.id + ':')
      && !item.voices.some(voice => voice.name === key));
    return {...item, voices: [...item.voices, ...custom.map(name => ({
      name, displayName: item.name + ' · ' + (draft?.providerVoiceNames[name] ?? name.slice(item.id.length + 1)),
    }))]};
  });
  const voices = {native, edge, providers, enabledProviders: draft?.enabledProviders ?? [], fish: [...fish, ...savedFish], edgeLoading, loadEdge,
    nativeError: errorText(nativeError, locale), edgeError: errorText(edgeError, locale), fishError: errorText(fishError, locale)};
  const platform = snapshot?.platform === 'win32' ? 'Windows' : 'macOS';
  const status = loading ? t.loading : saving ? t.saving : dirty ? t.dirty : snapshot ? t.loaded : t.notLoaded;

  return <div className={page === 'viewers' ? 'app-shell managing' : 'app-shell'}>
    {isDemo && <aside className="demo-strip">
      <div><strong>{t.demoTitle}</strong><span>{t.demoInfo}</span>
        <a href="https://github.com/litomore-live/blivechat-say" target="_blank" rel="noopener noreferrer">GitHub <ExternalLink size={13} /></a>
      </div>
    </aside>}
    <Masthead />
    <header className="toolbar">
      <nav aria-label={t.pages}>
        {pages.map(item => <button type="button" key={item} aria-current={page === item ? 'page' : undefined} onClick={() => {
          setPage(item);
          history.replaceState(null, '', item === 'viewers' ? location.pathname + location.search : '#' + item);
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
          <ChevronDown size={14} aria-hidden="true" />
        </label>
        <button type="button" className="button reload" title={t.reload} aria-label={t.reload} onClick={reload} disabled={loading || saving}><RotateCcw size={16} /></button>
        <button type="button" className="button primary" disabled={!dirty || saving || loading} onClick={save}><Save size={17} />{t.save}</button>
      </div>
    </header>
    <main className="content">
      <h1 className="sr-only">{t[page]}</h1>
      {error && <div className="notice error" role="alert"><CircleAlert size={18} />{t[error.action]} · {errorText(error.cause, locale)}</div>}
      {message && <div className="notice" role="status"><Check size={18} />{t[message]}</div>}
      {page === 'history' && <LocaleContext value={locale}><HistoryPanel /></LocaleContext>}
      {draft && snapshot && baseline && <LocaleContext value={locale}><fieldset className="panels" disabled={saving || loading} aria-label={t.settings}>
        {page === 'voice' && <VoicePanel draft={draft} change={change} platform={snapshot.platform} voices={voices} />}
        {page === 'services' && <ServicesPanel draft={draft} change={change} snapshot={snapshot} voices={voices} toggleFish={toggleFish} />}
        {page === 'events' && <EventsPanel draft={draft} change={change} />}
        {page === 'rules' && <RulesPanel draft={draft} change={change} />}
        <div className="viewer-page" hidden={page !== 'viewers'}>
          <ViewersPanel visible={page === 'viewers'} draft={draft} change={change} voices={voices} baseline={baseline} platform={snapshot.platform}
            viewerState={viewerState} viewerError={viewerError ? t.viewerError : ''} />
        </div>
      </fieldset></LocaleContext>}
      {isDemo ? <footer className="demo-credit">
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" shapeRendering="crispEdges">
          <path fill="var(--ink)" d="M2 2h5v2h2V2h5v2h2v5h-2v2h-2v2h-2v2H6v-2H4v-2H2V9H0V4h2z"/>
          <path fill="var(--pink)" d="M3 3h3v2h4V3h3v2h2v3h-2v2h-2v2H9v2H7v-2H5v-2H3V8H1V5h2z"/>
          <path fill="white" d="M3 5h2v2H3z"/>
        </svg>
        {locale === 'zh-CN' ? '界面设计采用' : 'Styled with'}
        <a href="https://litomore-live.github.io/ui/" target="_blank" rel="noopener noreferrer">LitoMore Live UI <ExternalLink size={12} /></a>
      </footer> : snapshot && <footer className="config-path"><Monitor size={14} /><span>{t.local(platform)}</span><FileText size={14} /><code title={snapshot.path}>{snapshot.path}</code></footer>}
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
