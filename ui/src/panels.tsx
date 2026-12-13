import {useEffect, useState, type FormEvent, type ReactNode} from 'react';
import {AudioLines, ChevronRight, CircleHelp, Headphones, Library, ListFilter, LockKeyhole, Mic2, Play, Plus, Radio, SlidersHorizontal, Trash2, UsersRound} from 'lucide-react';
import {displayVoice, Field, NameList, NumberField, ReplacementEditor, Switch, VoicePicker, type VoiceOptions} from './fields';
import {previewSettings, request, type Draft, type EventKey, type PlaybackSource, type Snapshot, type ViewerDraft, type ViewerVoiceState} from './settings';

const wave = [7, 13, 22, 12, 30, 43, 23, 12, 36, 58, 41, 22, 63, 88, 52, 33, 48, 67, 29, 43, 75, 100, 56, 34, 51, 23, 34, 62, 81, 46, 29, 47, 62, 33, 18, 27, 38, 20, 12, 18, 9];

function Waveform({className = ''}: {className?: string}) {
  return <div className={`waveform ${className}`} aria-hidden="true">
    {wave.map((height, index) => <i key={index} style={{height: `${height}%`}} />)}
  </div>;
}

export function Intro({page}: {page: 'voice' | 'events' | 'viewers'}) {
  const info = {
    voice: {title: '音色与试听', subtitle: '设置直播间的默认声音，在本机试听。', icon: AudioLines},
    events: {title: '播报事件', subtitle: '选择哪些直播事件会出声，设置播报队列和房间范围。', icon: Radio},
    viewers: {title: '观众规则', subtitle: '为观众设置昵称读音、音色、音量和静音规则。', icon: UsersRound},
  }[page];
  return <section className="hero" aria-labelledby="page-heading">
    <div className="hero-copy"><info.icon className="hero-icon" size={22} />
      <h1 id="page-heading">{info.title}</h1><p>{info.subtitle}</p>
    </div>
    <Waveform className="hero-wave" />
  </section>;
}

function Card({title, hint, icon, children, className = ''}: {title: string; hint?: string; icon: ReactNode; children: ReactNode; className?: string}) {
  return <section className={`card ${className}`}>
    <header className="card-header"><span className="card-icon" aria-hidden="true">{icon}</span>
      <div><h2>{title}</h2>{hint && <p>{hint}</p>}</div>
    </header>
    {children}
  </section>;
}

type PanelProps = {draft: Draft; change: (update: Partial<Draft>) => void};

const playbackSources: {key: PlaybackSource; label: string}[] = [
  {key: 'native', label: 'macOS 系统语音'},
  {key: 'edge', label: 'Edge TTS'},
  {key: 'fish', label: 'Fish Audio'},
];

function FishAudioModels({models, onChange}: {models: Draft['fishAudioVoices']; onChange: (models: Draft['fishAudioVoices']) => void}) {
  const [modelId, setModelId] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const entries = Object.entries(models);

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = modelId.trim().toLowerCase();
    if (!/^[a-f0-9]{32}$/u.test(id)) return setError('请输入 32 位十六进制 Model ID。');
    if (Object.hasOwn(models, id)) return setError('这个 Model ID 已在列表中。');
    onChange({...models, [id]: name.trim()});
    setModelId('');
    setName('');
    setError('');
  }

  function remove(id: string) {
    const next = {...models};
    delete next[id];
    setError('');
    onChange(next);
  }

  async function getName() {
    const id = modelId.trim().toLowerCase();
    if (!/^[a-f0-9]{32}$/u.test(id)) return setError('请输入 32 位十六进制 Model ID。');
    setError('');
    setLookingUp(true);
    try {
      const {title} = await request<{title: string}>(`fish-model?id=${id}`);
      setName(title);
    } catch (error) {
      setError(`${(error as Error).message}。你也可以手动填写名称。`);
    } finally {
      setLookingUp(false);
    }
  }

  return <Card title="Fish Audio 音色库" hint="从 Fish Audio 的音色页面复制 Model ID，添加后即可在音色下拉框中选择。" icon={<Library size={18} />} className="full-width">
    <form onSubmit={add} className="fish-model-form">
      <div className="field-grid">
        <Field label="Model ID"><input disabled={lookingUp} value={modelId} spellCheck={false} autoComplete="off" onChange={event => {
          setModelId(event.target.value);
          setError('');
        }} /></Field>
        <Field label="显示名称（可选）"><input disabled={lookingUp} value={name} onChange={event => setName(event.target.value)} /></Field>
      </div>
      <div className="preview-footer">
        <button type="button" className="button button-small" onClick={getName} disabled={lookingUp || !modelId.trim()}>
          {lookingUp ? '正在获取名称…' : '获取名称'}
        </button>
        <button className="button button-small" disabled={lookingUp || !modelId.trim()}><Plus size={16} />添加音色</button>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
    </form>
    {entries.length > 0 && <ul className="fish-model-list">
      {entries.map(([id, label]) => <li key={id}>
        <span>{label && <strong>{label}</strong>}<code className="hint">{id}</code></span>
        <button type="button" className="text-button danger" aria-label={`删除 ${label || id}`} onClick={() => remove(id)}><Trash2 size={16} />删除</button>
      </li>)}
    </ul>}
  </Card>;
}

function PreviewForm({draft, viewer}: {draft: Draft; viewer?: {name: string; voice: string; playbackGain?: number}}) {
  const voice = viewer?.voice ?? draft.default.voice;
  const [sample, setSample] = useState('欢迎来到直播间！今天想聊些什么？');
  const [playing, setPlaying] = useState(false);
  const [result, setResult] = useState<{text: string; error?: boolean} | null>(null);

  async function play(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPlaying(true);
    setResult(null);
    try {
      const settings = previewSettings(draft);
      const users = viewer && {[viewer.name]: {voice: voice || undefined, playbackGain: viewer.playbackGain}};
      await request('preview', 'POST', {text: sample, author: viewer?.name, settings: {...settings, users}});
      setResult({text: '试听完成'});
    } catch (error) {
      setResult({text: (error as Error).message, error: true});
    } finally {
      setPlaying(false);
    }
  }

  return <form className="preview-form" onSubmit={play}>
    <Field label="试听文本"><textarea rows={3} value={sample} onChange={event => setSample(event.target.value)} /></Field>
    <div className="preview-footer">
      <button className="button primary" disabled={playing || !sample.trim()}>{playing ? <AudioLines size={16} /> : <Play size={16} fill="currentColor" />}{playing ? '播放中…' : '播放试听'}</button>
      <span className="hint">声音从本机播放</span>
    </div>
    {voice.startsWith('edge:') && <p className="hint">试听文本会发送给 Microsoft 进行语音合成。</p>}
    {voice.startsWith('fish:') && <p className="hint">试听文本会发送给 Fish Audio 进行语音合成。</p>}
    {result && <p className={result.error ? 'field-error' : 'success'} role={result.error ? 'alert' : 'status'}>{result.text}</p>}
  </form>;
}

export function VoicePanel({draft, change, platform, voices}: PanelProps & {platform: Snapshot['platform']; voices: VoiceOptions}) {
  const win = platform === 'win32';
  const speech = draft.default;
  const update = (settings: Partial<Draft['default']>) => change({default: {...speech, ...settings}});

  return <div className="panel-grid">
    <Card title="默认音色" hint="用于没有单独设置音色的观众。" icon={<Mic2 size={19} />}>
      <VoicePicker label="音色" empty="使用系统默认音色" value={speech.voice} voices={voices} onChange={voice => update({voice})} />
      <div className="field-grid">
        <NumberField label="语速" value={speech.rate} onChange={rate => update({rate})} placeholder="系统默认" min={win ? -10 : 1}
          max={win ? 10 : undefined} hint={win ? '−10 到 10' : '每分钟单词数'} />
        {win ? <NumberField label="音量" value={speech.volume} onChange={volume => update({volume})} placeholder="系统默认" min={0} max={100} hint="0 到 100" />
          : <Field label="音频输出" hint="输入设备名称或 ID。"><input value={speech.audioDevice} onChange={event => update({audioDevice: event.target.value})} placeholder="系统默认设备" /></Field>}
      </div>
    </Card>
    <Card title="试听" hint="可以先试听，再保存设置。" icon={<Headphones size={19} />}>
      <PreviewForm draft={draft} />
    </Card>
    {!win && <Card title="播放音量" hint="按来源调整播放音量。1 为原始音量，0 为静音，最大为 2。" icon={<SlidersHorizontal size={18} />} className="full-width">
      <div className="field-grid gain-grid">
        {playbackSources.map(({key, label}) => <NumberField key={key} label={label} min={0} max={2} step="any" placeholder="1"
          value={speech.playbackGains[key]} onChange={gain => update({playbackGains: {...speech.playbackGains, [key]: gain}})} />)}
      </div>
    </Card>}
    <FishAudioModels models={draft.fishAudioVoices} onChange={fishAudioVoices => change({fishAudioVoices})} />
    <Card title="全局自定义读音" hint="替换弹幕和醒目留言中的原文。读音留空时，略过对应原文。" icon={<SlidersHorizontal size={18} />} className="full-width">
      <ReplacementEditor items={speech.replacements} onChange={replacements => update({replacements})} />
    </Card>
  </div>;
}

const events: Array<{key: EventKey; label: string; hint: string}> = [
  {key: 'text', label: '弹幕', hint: '观众发送的文字消息'},
  {key: 'enter', label: '进场', hint: '观众进入直播间'},
  {key: 'follow', label: '关注', hint: '观众关注主播'},
  {key: 'like', label: '点赞', hint: '观众为直播间点赞'},
  {key: 'superChat', label: '醒目留言', hint: 'Super Chat 金额和留言'},
  {key: 'paidGift', label: '付费礼物', hint: '观众送出的付费礼物'},
  {key: 'freeGift', label: '免费礼物', hint: '观众送出的免费礼物'},
  {key: 'member', label: '大航海', hint: '观众开通或续费大航海'},
];

export function EventsPanel({draft, change}: PanelProps) {
  const enabled = Object.values(draft.events).filter(Boolean).length;
  return <div className="panel-grid">
    <Card title="事件开关" hint={`已开启 ${enabled} 项，共 ${events.length} 项。`} icon={<Radio size={19} />}>
      <div className="switch-list">{events.map(({key, label, hint}) => <Switch key={key} label={label} hint={hint}
        checked={draft.events[key]} onChange={checked => change({events: {...draft.events, [key]: checked}})} />)}</div>
      <p className="assist"><CircleHelp size={16} />进场、关注和点赞依赖可选的事件桥接。</p>
    </Card>
    <div className="stack">
      <Card title="播报范围" hint="按直播间号筛选事件。" icon={<ListFilter size={19} />}>
        <Field label="直播间号" hint="用逗号或空格分隔，留空时包含所有直播间。"><input value={draft.roomIds}
          onChange={event => change({roomIds: event.target.value})} placeholder="如 123456, 789012" /></Field>
        <Switch label="关注事件网页版补充" hint="用于身份码连接的房间。更改后需要重启 blivechat。" checked={draft.followWebFallback}
          onChange={followWebFallback => change({followWebFallback})} />
      </Card>
      <Card title="播报队列" hint="限制等待中的播报条数和时长。" icon={<SlidersHorizontal size={18} />}>
        <div className="field-grid">
          <NumberField label="队列上限" value={draft.maxQueueSize} onChange={maxQueueSize => change({maxQueueSize})} min={1} hint="条" />
          <NumberField label="等待时限" value={draft.maxAgeSeconds} onChange={maxAgeSeconds => change({maxAgeSeconds})} min={1} hint="秒" />
        </div>
        <NumberField label="最大播报字数" value={draft.maxLength} onChange={maxLength => change({maxLength})} min={1} />
      </Card>
    </div>
  </div>;
}

export function ViewersPanel({draft, change, voices, saved, platform, viewerState, viewerError, selected, select}: PanelProps & {
  voices: VoiceOptions; saved: Snapshot['config']; platform: Snapshot['platform']; viewerState: ViewerVoiceState | null; viewerError: string;
  selected: string; select: (name: string) => void;
}) {
  const [newName, setNewName] = useState('');
  const names = [...new Set([...Object.keys(draft.users), ...Object.keys(viewerState ?? {})])].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const active = names.includes(selected) ? selected : names[0];
  const user = active && Object.hasOwn(draft.users, active) ? draft.users[active] : undefined;
  const live = active ? describe(active) : undefined;

  useEffect(() => {
    if ((active ?? '') !== selected) select(active ?? '');
  }, [active, select, selected]);

  function describe(name: string) {
    const rule = Object.hasOwn(saved.users, name) ? saved.users[name] : undefined;
    const row = viewerState && Object.hasOwn(viewerState, name) ? viewerState[name] : undefined;
    const waiting = viewerError ? '暂不可用' : '读取中…';
    const voice = rule?.voice || viewerState ? displayVoice(rule?.voice ?? row?.voice ?? saved.default.voice, voices) : waiting;
    const limit = row?.limit ?? rule?.dailyVoiceChangeLimit ?? saved.default.dailyVoiceChangeLimit;
    const usage = viewerState ? `${row?.usedToday ?? 0} / ${limit} 次` : waiting;
    return {voice, selectedVoice: row?.voice, locked: Boolean(rule?.voice), usage};
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newName.trim()) return;
    if (!names.includes(newName)) change({users: {...draft.users, [newName]: {}}});
    select(newName);
    setNewName('');
  }

  function update(settings: Partial<ViewerDraft>) {
    if (active) change({users: {...draft.users, [active]: {...user, ...settings}}});
  }

  function remove() {
    if (!active) return;
    const users = {...draft.users};
    delete users[active];
    change({users});
  }

  return <div className="panel-grid viewers-grid">
    <Card title="观众名单" hint="使用观众在直播间显示的原始昵称。" icon={<UsersRound size={19} />}>
      <form className="add-row" onSubmit={add}>
        <input aria-label="观众昵称" placeholder="输入观众昵称" value={newName} onChange={event => setNewName(event.target.value)} />
        <button className="button button-small" disabled={!newName.trim()}><Plus size={16} />添加</button>
      </form>
      {viewerError && <p className="field-error" role="alert">{viewerError}</p>}
      {names.length > 0 ? <ul className="viewer-list">{names.map(name => <li key={name}>
        <button type="button" aria-pressed={name === active} onClick={() => select(name)}>
          <span className="viewer-list-entry"><strong>{name}</strong><span className="hint">{describe(name).voice}</span></span><ChevronRight size={16} />
        </button>
      </li>)}</ul> : <p className="hint">{viewerState ? '暂无观众。' : viewerError ? '观众音色暂时不可用。' : '正在读取观众音色…'}</p>}
    </Card>
    <Card title={active ?? '观众设置'} hint={active ? undefined : '选择或添加一位观众，编辑对应的播报规则。'} icon={<LockKeyhole size={18} />}>
      {active && live && <>
        <dl className="viewer-current">
          <div><dt>当前音色偏好</dt><dd>{live.voice}{live.locked && <span>已锁定</span>}</dd></div>
          <div><dt>今日换音</dt><dd>{live.usage}</dd></div>
        </dl>
        <Field label="昵称读音"><input value={user?.spokenName ?? ''} placeholder="按原始昵称播报" onChange={event => update({spokenName: event.target.value || undefined})} /></Field>
        <Switch label="只读弹幕正文" hint="跳过「昵称说」，醒目留言和其他事件仍会播报昵称。"
          checked={user?.chatBodyOnly ?? false} onChange={chatBodyOnly => update({chatBodyOnly})} />
        <VoicePicker label="固定音色" empty="未锁定" value={user?.voice ?? ''} voices={voices} onChange={voice => update({voice: voice || undefined})} />
        <NumberField label="个人音量倍率" value={user?.playbackGain ?? null} min={0} max={2} step="any" placeholder="1"
          hint={platform === 'win32' ? '0 到 2 倍，留空为 1，0 为静音。与默认音量相乘，最高为 100。'
            : '0 到 2 倍，留空为 1，0 为静音。与音色来源的播放音量相乘。'}
          onChange={gain => update({playbackGain: gain ?? undefined})} />
        {user?.playbackGain === 0 ? <p className="viewer-preview hint">当前倍率为静音，调高后可试听。</p>
          : (user?.voice || viewerState) && <details className="viewer-preview" key={active}>
            <summary className="text-button"><Headphones size={16} />试听个人音量</summary>
            <PreviewForm draft={draft} viewer={{name: active, voice: user?.voice ?? live.selectedVoice ?? draft.default.voice,
              playbackGain: user?.playbackGain}} />
          </details>}
        <NumberField label="每日换音次数" hint="留空时使用全局次数。" value={user?.dailyVoiceChangeLimit ?? null} min={0}
          placeholder="继承全局设置" onChange={limit => update({dailyVoiceChangeLimit: limit ?? undefined})} />
        <div className="field"><span className="field-label">自定义读音</span><ReplacementEditor items={user?.replacements ?? []}
          onChange={replacements => update({replacements})} /></div>
        {user && <button type="button" className="text-button danger" onClick={remove}><Trash2 size={16} />移除观众规则</button>}
      </>}
    </Card>
    <Card title="忽略名单" hint="输入要静音的观众昵称。" icon={<ListFilter size={19} />}>
      <div className="field"><span className="field-label">忽略所有播报</span><NameList label="忽略所有播报的观众" names={draft.ignoredUsers}
        onChange={ignoredUsers => change({ignoredUsers})} /></div>
      <div className="field"><span className="field-label">仅忽略进场播报</span><NameList label="忽略进场播报的观众" names={draft.ignoredEnterUsers}
        onChange={ignoredEnterUsers => change({ignoredEnterUsers})} /></div>
    </Card>
    <Card title="换音规则" hint="控制观众使用弹幕命令换音的次数。" icon={<SlidersHorizontal size={18} />}>
      <NumberField label="默认每日换音次数" hint="设为 0 可停用观众换音。" value={draft.default.dailyVoiceChangeLimit} min={0}
        onChange={dailyVoiceChangeLimit => change({default: {...draft.default, dailyVoiceChangeLimit}})} />
      <NumberField label="主播直播间号" hint="允许该房间的主播通过弹幕命令为观众换音。" value={draft.ownerRoomId}
        min={1} placeholder="留空时停用" onChange={ownerRoomId => change({ownerRoomId})} />
      <Switch label="允许用 /voice 选择 Fish Audio" hint="适用于观众自选和主播代选。"
        checked={draft.allowFishAudioVoiceCommands} onChange={allowFishAudioVoiceCommands => change({allowFishAudioVoiceCommands})} />
    </Card>
  </div>;
}
