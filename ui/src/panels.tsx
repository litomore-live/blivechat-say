import {useContext, useState, type ReactNode} from 'react';
import {AudioLines, CircleHelp, Headphones, ListFilter, Mic2, Play, Radio, SlidersHorizontal} from 'lucide-react';
import {LocaleContext, messages, useMessages} from './i18n';
import {Field, NumberField, ReplacementEditor, Switch, VoicePicker, type VoiceOptions} from './fields';
import {errorText, previewSettings, request, type Draft, type EventKey, type PlaybackSource, type Snapshot} from './settings';

export function Card({title, hint, icon, children, className = ''}: {title: string; hint?: string; icon: ReactNode; children: ReactNode; className?: string}) {
  return <section className={`card ${className}`}>
    <header className="card-header"><span className="card-icon" aria-hidden="true">{icon}</span>
      <div><h2>{title}</h2>{hint && <p>{hint}</p>}</div>
    </header>
    {children}
  </section>;
}

export type PanelProps = {draft: Draft; change: (update: Partial<Draft>) => void};

const playbackSources: PlaybackSource[] = ['native', 'edge', 'fish'];

type PreviewState = {voiceId?: string; text: string; reading?: string; result: 'playing' | 'done' | Error};

export function usePreview(draft: Draft, viewer?: {name: string; voice: string; playbackGain?: number}) {
  const [state, setState] = useState<PreviewState>();
  const selected = viewer?.voice || draft.default.voice;
  const fallback = !draft.fishAudioEnabled && selected.startsWith('fish:');
  const voice = fallback ? (draft.default.voice.startsWith('fish:') ? '' : draft.default.voice) : selected;
  const playing = state?.result === 'playing';

  async function play(text: string, voiceId?: string) {
    if (playing || !text.trim()) return;
    setState({voiceId, text, result: 'playing'});
    try {
      const fish = voiceId?.startsWith('fish:');
      const settings = previewSettings(draft, fish ? voiceId?.slice(5) : undefined);
      if (!fish && voiceId !== undefined) settings.default.voice = voiceId;
      const users = viewer && {[viewer.name]: {voice: viewer.voice || undefined, playbackGain: viewer.playbackGain}};
      const {reading} = await request<{reading?: string}>('preview', 'POST', {text, author: viewer?.name, settings: {...settings, users}});
      setState({voiceId, text, reading, result: 'done'});
    } catch (error) {
      setState({voiceId, text, result: error as Error});
    }
  }

  return {voice, fallback, playing, play, state};
}

type Preview = ReturnType<typeof usePreview>;

export function PreviewResult({state, text, voiceId}: {state?: PreviewState; text: string; voiceId?: string}) {
  const locale = useContext(LocaleContext);
  if (!state || state.voiceId !== voiceId || state.text !== text || state.result === 'playing') return null;
  return state.result === 'done'
    ? <p className="success" role="status">{messages[locale].previewDone}{state.reading && <bdi className="demo-reading">{state.reading}</bdi>}</p>
    : <p className="field-error" role="alert">{errorText(state.result, locale)}</p>;
}

export function PreviewForm({preview}: {preview: Preview}) {
  const t = useMessages();
  const {voice, playing, state} = preview;
  const [customSample, setSample] = useState<string>();
  const sample = customSample ?? t.sample;
  const active = playing && !state?.voiceId;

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

export function VoicePanel({draft, change, platform, voices}: PanelProps & {platform: Snapshot['platform']; voices: VoiceOptions}) {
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
    </Card>
  </div>;
}
