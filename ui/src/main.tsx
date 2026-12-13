import {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {AudioLines, Check, CircleAlert, FileText, Monitor, Radio, RotateCcw, Save, UsersRound} from 'lucide-react';
import {EventsPanel, Intro, ViewersPanel, VoicePanel} from './panels';
import {audioSettings, request, toConfig, toDraft, withoutAudioSettings, type AudioSettings, type Draft, type Snapshot,
  type ViewerVoiceState, type Voice} from './settings';
import './style.css';

const pages = [
  {id: 'voice', label: '音色与试听', icon: AudioLines},
  {id: 'events', label: '播报事件', icon: Radio},
  {id: 'viewers', label: '观众规则', icon: UsersRound},
] as const;

function App() {
  const [page, setPage] = useState<typeof pages[number]['id']>('voice');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [baseline, setBaseline] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [native, setNative] = useState<Voice[]>([]);
  const [nativeError, setNativeError] = useState('');
  const [edge, setEdge] = useState<Voice[] | null>(null);
  const [edgeError, setEdgeError] = useState('');
  const [edgeLoading, setEdgeLoading] = useState(false);
  const [fish, setFish] = useState<Voice[]>([]);
  const [fishError, setFishError] = useState('');
  const [viewerState, setViewerState] = useState<ViewerVoiceState | null>(null);
  const [viewerError, setViewerError] = useState('');
  const [selected, setSelected] = useState('');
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
    setError('');
    setMessage('');
    setLoading(true);
    try {
      accept(await request<Snapshot>('settings'));
    } catch (error) {
      setError(`读取配置失败：${(error as Error).message}`);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSettings();
    void request<Voice[]>('voices').then(setNative, error => setNativeError(error.message));
    void request<Voice[]>('voices?source=fish').then(setFish, error => setFishError(error.message));
  }, []);

  useEffect(() => {
    if (page !== 'viewers' || !snapshot) return;
    let stopped = false;
    let timer: number | undefined;
    async function refresh() {
      try {
        const state = await request<ViewerVoiceState>('viewer-state');
        if (!stopped) {
          setViewerState(state);
          setViewerError('');
        }
      } catch {
        if (!stopped) setViewerError('观众音色暂时无法更新。');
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
    if (!dirty || window.confirm('重新载入会丢弃未保存的修改。继续吗？')) void loadSettings();
  }

  function change(update: Partial<Draft>) {
    setDraft(current => current && {...current, ...update});
    setMessage('');
  }

  async function loadEdge() {
    setEdgeLoading(true);
    setEdgeError('');
    try {
      setEdge(await request<Voice[]>('voices?source=edge'));
    } catch (error) {
      setEdgeError(`Edge 音色加载失败：${(error as Error).message}`);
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
    setError('');
    setMessage('');
    setSaving(true);
    try {
      const saved = await request<Snapshot>('settings', 'PUT', {
        config: withoutAudioSettings(toConfig(draft)), revision: snapshot.revision,
      });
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
      setMessage(saved.config.followWebFallback === snapshot.config.followWebFallback
        ? '设置已保存，运行中的插件会自动加载。' : '设置已保存。关注事件网页版补充需要重启 blivechat 才会生效。');
    } catch (error) {
      setError(`保存失败：${(error as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  async function saveAudio() {
    if (!draft || !snapshot || saving) return;
    setError('');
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
      setMessage('音色库与播放音量已保存。');
    } catch (error) {
      setError(`保存失败：${(error as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  const savedFish = Object.entries(draft?.fishAudioVoices ?? {}).map(([id, name]) => ({
    name: `fish:${id}`, displayName: name || `Fish Audio · ${id}`,
  }));
  const voices = {native, edge, fish: [...fish, ...savedFish], nativeError, edgeError, edgeLoading, fishError, loadEdge};
  const platform = snapshot?.platform === 'win32' ? 'Windows' : 'macOS';
  const status = loading ? '正在载入' : saving ? '正在保存' : dirty ? '有未保存的修改' : snapshot ? '配置已载入' : '配置未载入';

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-icon"><AudioLines size={25} /></span>
        <div><strong>blivechat-say</strong><span>语音播报控制台</span></div>
      </div>
      <nav aria-label="设置页面">
        {pages.map(item => <button type="button" key={item.id} aria-current={page === item.id ? 'page' : undefined} onClick={() => setPage(item.id)}>
          <item.icon size={19} /><span>{item.label}</span>
        </button>)}
      </nav>
      {snapshot && <div className="host"><Monitor size={17} /><span>{platform} 本机</span></div>}
    </aside>
    <main className="workspace">
      <div className="toolbar"><div className="sync-state" role="status"><span className={dirty ? 'status-dot dirty' : 'status-dot'} />{status}</div>
        <div className="toolbar-actions">
          <button type="button" className="button reload" title="重新载入配置" aria-label="重新载入配置" onClick={reload} disabled={loading || saving}><RotateCcw size={16} /></button>
          <button type="button" className="button primary" disabled={!rulesDirty || saving || loading} onClick={save}><Save size={17} />保存设置</button>
          {(page === 'voice' || audioDirty) && <button type="button" className="button primary" disabled={!audioDirty || saving || loading}
            onClick={saveAudio}><Save size={17} />保存音色库与音量</button>}
        </div>
      </div>
      <div className="content">
        <Intro page={page} />
        {error && <div className="notice error" role="alert"><CircleAlert size={18} />{error}</div>}
        {message && <div className="notice" role="status"><Check size={18} />{message}</div>}
        {draft && snapshot && <fieldset className="panels" disabled={saving || loading} aria-label="设置选项">
          {page === 'voice' && <VoicePanel draft={draft} change={change} platform={snapshot.platform} voices={voices} />}
          {page === 'events' && <EventsPanel draft={draft} change={change} />}
          {page === 'viewers' && <ViewersPanel draft={draft} change={change} voices={voices} saved={snapshot.config} platform={snapshot.platform}
            viewerState={viewerState} viewerError={viewerError} selected={selected} select={setSelected} />}
        </fieldset>}
        {snapshot && <footer className="config-path"><FileText size={15} /><span>配置文件</span><code title={snapshot.path}>{snapshot.path}</code></footer>}
      </div>
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
