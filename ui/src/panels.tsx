import {useContext, useState, type FormEvent, type ReactNode} from 'react';
import {AudioLines, CircleHelp, Headphones, Library, ListFilter, Mic2, Play, Plus, Radio, SlidersHorizontal, Trash2} from 'lucide-react';
import {LocaleContext, messages, useMessages} from './i18n';
import {Field, NumberField, ReplacementEditor, Switch, VoicePicker, type VoiceOptions} from './fields';
import {errorText, previewSettings, request, type Draft, type EventKey, type PlaybackSource, type Snapshot} from './settings';

function Card({title, hint, icon, children, className = ''}: {title: string; hint?: string; icon: ReactNode; children: ReactNode; className?: string}) {
  return <section className={`card ${className}`}>
    <header className="card-header"><span className="card-icon" aria-hidden="true">{icon}</span>
      <div><h2>{title}</h2>{hint && <p>{hint}</p>}</div>
    </header>
    {children}
  </section>;
}

export type PanelProps = {draft: Draft; change: (update: Partial<Draft>) => void};

const playbackSources: PlaybackSource[] = ['native', 'edge', 'fish'];

type PreviewState = {modelId?: string; text: string; result: 'playing' | 'done' | Error};

export function usePreview(draft: Draft, viewer?: {name: string; voice: string; playbackGain?: number}) {
  const [state, setState] = useState<PreviewState>();
  const selected = viewer?.voice || draft.default.voice;
  const fallback = !draft.fishAudioEnabled && selected.startsWith('fish:');
  const voice = fallback ? (draft.default.voice.startsWith('fish:') ? '' : draft.default.voice) : selected;
  const playing = state?.result === 'playing';

  async function play(text: string, modelId?: string) {
    if (playing || !text.trim()) return;
    setState({modelId, text, result: 'playing'});
    try {
      const settings = previewSettings(draft, modelId);
      const users = viewer && {[viewer.name]: {voice: viewer.voice || undefined, playbackGain: viewer.playbackGain}};
      await request('preview', 'POST', {text, author: viewer?.name, settings: {...settings, users}});
      setState({modelId, text, result: 'done'});
    } catch (error) {
      setState({modelId, text, result: error as Error});
    }
  }

  return {voice, fallback, playing, play, state};
}

type Preview = ReturnType<typeof usePreview>;

function PreviewResult({state, text, modelId}: {state?: PreviewState; text: string; modelId?: string}) {
  const locale = useContext(LocaleContext);
  if (!state || state.modelId !== modelId || state.text !== text || state.result === 'playing') return null;
  return state.result === 'done'
    ? <p className="success" role="status">{messages[locale].previewDone}</p>
    : <p className="field-error" role="alert">{errorText(state.result, locale)}</p>;
}

type FishSwitch = {toggleFish: (enabled: boolean) => void};

function FishAudioModels({draft, change, preview, muted, toggleFish}: PanelProps & FishSwitch & {preview: Preview; muted: boolean}) {
  const models = draft.fishAudioVoices;
  const locale = useContext(LocaleContext);
  const t = messages[locale];
  const [modelId, setModelId] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<'invalidId' | 'duplicateId' | Error | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const entries = Object.entries(models);
  const [customSample, setSample] = useState<string>();
  const sample = customSample ?? t.sample;
  const id = modelId.trim().toLowerCase();
  const validId = /^[a-f0-9]{32}$/u.test(id);
  const canPlay = draft.fishAudioEnabled && !muted && !preview.playing && Boolean(sample.trim());
  const {fishAudioTimeoutSeconds, maxAgeSeconds} = draft;
  const shortWait = maxAgeSeconds !== null && fishAudioTimeoutSeconds !== null && maxAgeSeconds < fishAudioTimeoutSeconds;

  function previewButton(target: string, label?: string) {
    const playing = preview.playing && preview.state?.modelId === target;
    const action = playing ? t.playing : label ? t.preview : t.previewId;
    return <button type="button" className="button button-small" disabled={!canPlay || (!label && !validId)}
      aria-label={label ? `${action} ${label}` : action} onClick={() => preview.play(sample, target)}>
      {playing ? <AudioLines size={15} /> : <Play size={15} fill="currentColor" />}{action}
    </button>;
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validId) return setError('invalidId');
    if (Object.hasOwn(models, id)) return setError('duplicateId');
    change({fishAudioVoices: {...models, [id]: name.trim()}});
    setModelId('');
    setName('');
    setError(null);
  }

  function remove(id: string) {
    const next = {...models};
    delete next[id];
    setError(null);
    change({fishAudioVoices: next});
  }

  async function getName() {
    if (!validId) return setError('invalidId');
    setError(null);
    setLookingUp(true);
    try {
      const {title} = await request<{title: string}>(`fish-model?id=${id}`);
      setName(title);
    } catch (error) {
      setError(error as Error);
    } finally {
      setLookingUp(false);
    }
  }

  return <Card title={t.library} hint={t.libraryHint} icon={<Library size={18} />} className="full-width">
    <Switch label={t.enableFish} hint={t.enableFishHint} checked={draft.fishAudioEnabled} onChange={toggleFish} />
    <div className="field-grid">
      <NumberField label={t.fishTimeout} value={fishAudioTimeoutSeconds} min={1} hint={t.fishTimeoutHint}
        onChange={fishAudioTimeoutSeconds => change({fishAudioTimeoutSeconds})} />
      <NumberField label={t.queueWait} value={maxAgeSeconds} min={1} hint={shortWait ? t.queueWaitShort : t.queueWaitHint}
        onChange={maxAgeSeconds => change({maxAgeSeconds})} />
    </div>
    <div className="field-grid fish-library">
      <form onSubmit={add} className="fish-model-form">
        <Field label="Model ID"><input disabled={lookingUp} value={modelId} spellCheck={false} autoComplete="off" onChange={event => {
          setModelId(event.target.value);
          setError(null);
        }} /></Field>
        <Field label={t.displayName}><input disabled={lookingUp} value={name} onChange={event => setName(event.target.value)} /></Field>
        <div className="preview-footer">
          {previewButton(id)}
          <button type="button" className="button button-small" onClick={getName} disabled={!draft.fishAudioEnabled || lookingUp || !id}>
            {lookingUp ? t.fetchingName : t.getName}
          </button>
          <button className="button button-small" disabled={lookingUp || !id}><Plus size={16} />{t.addVoice}</button>
        </div>
        {error && <p className="field-error" role="alert">{typeof error === 'string' ? t[error] : `${errorText(error, locale)} ${t.manualName}`}</p>}
        {!Object.hasOwn(models, id) && <PreviewResult state={preview.state} text={sample} modelId={id} />}
      </form>
      <Field label={t.sampleText} hint={!draft.fishAudioEnabled ? t.fishOff : muted ? t.mutedHint : t.previewProvider('Fish Audio')}>
        <textarea rows={5} value={sample} onChange={event => setSample(event.target.value)} />
      </Field>
    </div>
    {entries.length > 0 && <ul className="fish-model-list">
      {entries.map(([id, label]) => <li key={id}>
        <div className="fish-model-name">
          {label && <strong>{label}</strong>}<code className="hint">{id}</code>
          <PreviewResult state={preview.state} text={sample} modelId={id} />
        </div>
        {previewButton(id, label || id)}
        <button type="button" className="text-button danger" aria-label={`${t.remove} ${label || id}`} onClick={() => remove(id)}><Trash2 size={16} />{t.remove}</button>
      </li>)}
    </ul>}
  </Card>;
}

export function PreviewForm({preview}: {preview: Preview}) {
  const t = useMessages();
  const {voice, playing, state} = preview;
  const [customSample, setSample] = useState<string>();
  const sample = customSample ?? t.sample;
  const active = playing && !state?.modelId;

  return <form className="preview-form" onSubmit={event => {
    event.preventDefault();
    void preview.play(sample);
  }}>
    <Field label={t.sampleText}><textarea rows={3} value={sample} onChange={event => setSample(event.target.value)} /></Field>
    <div className="preview-footer">
      <button className="button primary" disabled={playing || !sample.trim()}>{active ? <AudioLines size={16} /> : <Play size={16} fill="currentColor" />}{active ? t.playing : t.play}</button>
      <span className="hint">{t.localAudio}</span>
    </div>
    {preview.fallback && <p className="hint">{t.fishFallback}</p>}
    {voice.startsWith('edge:') && <p className="hint">{t.previewProvider('Microsoft')}</p>}
    {voice.startsWith('fish:') && <p className="hint">{t.previewProvider('Fish Audio')}</p>}
    <PreviewResult state={state} text={sample} />
  </form>;
}

export function VoicePanel({draft, change, platform, voices, toggleFish}: PanelProps & FishSwitch & {platform: Snapshot['platform']; voices: VoiceOptions}) {
  const t = useMessages();
  const sourceLabels = {native: t.macVoices, edge: 'Edge TTS', fish: 'Fish Audio'};
  const preview = usePreview(draft);
  const win = platform === 'win32';
  const speech = draft.default;
  const update = (settings: Partial<Draft['default']>) => change({default: {...speech, ...settings}});

  return <div className="panel-grid">
    <Card title={t.defaultVoice} hint={t.defaultVoiceHint} icon={<Mic2 size={19} />}>
      <VoicePicker label={t.voiceLabel} empty={t.useSystemVoice} value={speech.voice} voices={voices} onChange={voice => update({voice})} />
      <div className="field-grid">
        <NumberField label={t.rate} value={speech.rate} onChange={rate => update({rate})} placeholder={t.systemDefault} min={win ? -10 : 1}
          max={win ? 10 : undefined} hint={win ? t.windowsRate : t.macRate} />
        {win ? <NumberField label={t.volume} value={speech.volume} onChange={volume => update({volume})} placeholder={t.systemDefault} min={0} max={100} hint={t.volumeRange} />
          : <Field label={t.output} hint={t.outputHint}><input value={speech.audioDevice} onChange={event => update({audioDevice: event.target.value})} placeholder={t.defaultDevice} /></Field>}
      </div>
    </Card>
    <Card title={t.preview} hint={t.previewHint} icon={<Headphones size={19} />}>
      <PreviewForm preview={preview} />
    </Card>
    {!win && <Card title={t.playbackVolume} hint={t.playbackHint} icon={<SlidersHorizontal size={18} />} className="full-width">
      <div className="field-grid gain-grid">
        {playbackSources.map(key => <NumberField key={key} label={sourceLabels[key]} min={0} max={2} step="any" placeholder="1"
          value={speech.playbackGains[key]} onChange={gain => update({playbackGains: {...speech.playbackGains, [key]: gain}})} />)}
      </div>
    </Card>}
    <FishAudioModels draft={draft} change={change} preview={preview} toggleFish={toggleFish} muted={(win ? speech.volume : speech.playbackGains.fish) === 0} />
    <Card title={t.globalReadings} hint={t.readingsHint} icon={<SlidersHorizontal size={18} />} className="full-width">
      <ReplacementEditor items={speech.replacements} onChange={replacements => update({replacements})} />
    </Card>
  </div>;
}

const events: EventKey[] = ['text', 'enter', 'follow', 'like', 'share', 'superChat', 'paidGift', 'freeGift', 'member'];

export function EventsPanel({draft, change}: PanelProps) {
  const t = useMessages();
  const enabled = Object.values(draft.events).filter(Boolean).length;
  return <div className="panel-grid">
    <Card title={t.eventTypes} hint={t.enabled(enabled, events.length)} icon={<Radio size={19} />}>
      <div className="switch-list">{events.map(key => <Switch key={key} label={t[key]} hint={t[`${key}Hint`]}
        checked={draft.events[key]} onChange={checked => change({events: {...draft.events, [key]: checked}})} />)}</div>
      <p className="assist"><CircleHelp size={16} />{t.bridgeHint}</p>
    </Card>
    <div className="stack">
      <Card title={t.rooms} hint={t.roomsHint} icon={<ListFilter size={19} />}>
        <Field label={t.roomIds} hint={t.roomIdsHint}><input value={draft.roomIds}
          onChange={event => change({roomIds: event.target.value})} placeholder={t.roomExample} /></Field>
        <Switch label={t.fallback} hint={t.fallbackHint} checked={draft.followWebFallback}
          onChange={followWebFallback => change({followWebFallback})} />
      </Card>
      <Card title={t.queue} hint={t.queueHint} icon={<SlidersHorizontal size={18} />}>
        <div className="field-grid">
          <NumberField label={t.queueSize} value={draft.maxQueueSize} onChange={maxQueueSize => change({maxQueueSize})} min={1} hint={t.announcements} />
          <NumberField label={t.maxWait} value={draft.maxAgeSeconds} onChange={maxAgeSeconds => change({maxAgeSeconds})} min={1} hint={t.seconds} />
        </div>
        <NumberField label={t.maxLength} value={draft.maxLength} onChange={maxLength => change({maxLength})} min={1} />
      </Card>
    </div>
  </div>;
}

export function RulesPanel({draft, change}: PanelProps) {
  const t = useMessages();
  return <div className="rules-panel">
    <Card title={t.rules} hint={t.rulesHint} icon={<SlidersHorizontal size={18} />}>
      <NumberField label={t.defaultLimit} hint={t.defaultLimitHint} value={draft.default.dailyVoiceChangeLimit} min={0}
        onChange={dailyVoiceChangeLimit => change({default: {...draft.default, dailyVoiceChangeLimit}})} />
      <NumberField label={t.ownerRoom} hint={t.ownerRoomHint} value={draft.ownerRoomId}
        min={1} placeholder={t.blankDisabled} onChange={ownerRoomId => change({ownerRoomId})} />
      <Switch label={t.allowFish} hint={draft.fishAudioEnabled ? t.allowFishHint : t.fishOff} disabled={!draft.fishAudioEnabled}
        checked={draft.allowFishAudioVoiceCommands} onChange={allowFishAudioVoiceCommands => change({allowFishAudioVoiceCommands})} />
    </Card>
  </div>;
}
