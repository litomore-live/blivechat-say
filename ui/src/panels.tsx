import {useState, type FormEvent, type ReactNode} from 'react';
import {AudioLines, CircleHelp, Headphones, Library, ListFilter, Mic2, Play, Plus, Radio, SlidersHorizontal, Trash2} from 'lucide-react';
import {Field, NumberField, ReplacementEditor, Switch, VoicePicker, type VoiceOptions} from './fields';
import {previewSettings, request, type Draft, type EventKey, type PlaybackSource, type Snapshot} from './settings';

function Card({title, hint, icon, children, className = ''}: {title: string; hint?: string; icon: ReactNode; children: ReactNode; className?: string}) {
  return <section className={`card ${className}`}>
    <header className="card-header"><span className="card-icon" aria-hidden="true">{icon}</span>
      <div><h2>{title}</h2>{hint && <p>{hint}</p>}</div>
    </header>
    {children}
  </section>;
}

export type PanelProps = {draft: Draft; change: (update: Partial<Draft>) => void};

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

export function PreviewForm({draft, viewer}: {draft: Draft; viewer?: {name: string; voice: string; playbackGain?: number}}) {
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

export function RulesPanel({draft, change}: PanelProps) {
  return <div className="rules-panel">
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
