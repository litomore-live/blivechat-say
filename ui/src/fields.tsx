import {useId, type ReactNode} from 'react';
import {ChevronDown, Cloud, Plus, X} from 'lucide-react';
import {useMessages} from './i18n';
import {replacement, type Replacement, type Provider, type Voice} from './settings';

export type VoiceOptions = {
  providers: Provider[];
  enabledProviders: string[];
  native: Voice[];
  edge: Voice[] | null;
  fish: Voice[];
  nativeError: string;
  edgeError: string;
  edgeLoading: boolean;
  fishError: string;
  loadEdge: () => void;
};

export function Field({label, hint, children}: {label: string; hint?: string; children: ReactNode}) {
  return <label className="field">
    <span className="field-label">{label}</span>
    {children}
    {hint && <span className="hint">{hint}</span>}
  </label>;
}

export function NumberField({label, hint, value, onChange, placeholder, min, max, step}: {
  label: string; hint?: string; value: number | null; onChange: (value: number | null) => void;
  placeholder?: string; min?: number; max?: number; step?: number | 'any';
}) {
  return <Field label={label} hint={hint}>
    <input type="number" value={value ?? ''} onChange={event => onChange(event.target.value === '' ? null : event.target.valueAsNumber)}
      placeholder={placeholder} min={min} max={max} step={step} />
  </Field>;
}

const voiceKey = (voice: Voice) => voice.identifier || voice.name;
const locale = (voice: Voice) => voice.languageCode ?? voice.culture ?? voice.language;
const voiceLabel = (voice: Voice) => [voice.displayName, locale(voice)?.replaceAll('_', '-')].filter(Boolean).join(' · ');

export function displayVoice(value: string, voices: VoiceOptions, systemVoice: string) {
  if (!value) return systemVoice;
  const fish = value.startsWith('fish:');
  const provider = voices.providers.find(item => item.voices.some(voice => voice.name === value));
  if (provider) return provider.voices.find(voice => voice.name === value)!.displayName;
  const available = value.startsWith('edge:') ? voices.edge ?? [] : fish ? voices.fish : voices.native;
  const key = fish ? value.toLowerCase() : value;
  const match = available.find(voice => voice.identifier === key) ?? available.find(voice => voice.name === key)
    ?? available.find(voice => voice.aliases?.includes(key));
  return match ? voiceLabel(match) : value;
}

function options(voices: Voice[]) {
  const choices = new Map<string, Voice>();
  for (const voice of voices) {
    const key = voiceKey(voice);
    if (voice.enabled !== false && !choices.has(key)) choices.set(key, voice);
  }
  return [...choices.values()].sort((a, b) => voiceLabel(a).localeCompare(voiceLabel(b), 'zh-CN'));
}

export function VoicePicker({label, empty, value, onChange, voices}: {
  label: string; empty: string; value: string; onChange: (value: string) => void; voices: VoiceOptions;
}) {
  const t = useMessages();
  const native = options(voices.native);
  const edge = options(voices.edge ?? []);
  const fish = options(voices.fish);
  const providers = voices.providers.filter(item => item.voices.length && (voices.enabledProviders.includes(item.id) || value.startsWith(item.id + ':')));
  const current = providers.find(item => value.startsWith(item.id + ':'));
  const all = [...native, ...edge, ...fish, ...providers.flatMap(item => item.voices)];
  const fishValue = value.startsWith('fish:') ? value.toLowerCase() : undefined;
  const customFish = fishValue !== undefined && fishValue !== 'fish:default' && !fish.some(voice => voiceKey(voice) === fishValue);
  const selectedValue = customFish ? 'fish:' : fishValue ?? value;
  const alias = all.find(voice => voice.name === value || voice.aliases?.includes(value));
  return <div className="voice-picker">
    <Field label={label}>
      <span className="select-wrap">
        <select value={selectedValue} onChange={event => onChange(event.target.value)}>
          <option value="">{empty}</option>
          {value && !customFish && !all.some(voice => voiceKey(voice) === value) && <option value={value}>{alias ? voiceLabel(alias) : value}</option>}
          {native.length > 0 && <optgroup label={t.native}>{native.map(voice => <option key={voiceKey(voice)} value={voiceKey(voice)}>{voiceLabel(voice)}</option>)}</optgroup>}
          {edge.length > 0 && <optgroup label={t.edge}>{edge.map(voice => <option key={voiceKey(voice)} value={voiceKey(voice)}>{voiceLabel(voice)}</option>)}</optgroup>}
          {(fish.length > 0 || customFish) && <optgroup label={t.fish}>
            {fish.map(voice => <option key={voiceKey(voice)} value={voiceKey(voice)}>{voiceLabel(voice)}</option>)}
            <option value="fish:">{t.customVoice}</option>
          </optgroup>}
          {providers.map(item => <optgroup key={item.id} label={item.name}>
            {item.voices.map(voice => <option key={voice.name} value={voice.name}>{voice.displayName}</option>)}
          </optgroup>)}
        </select>
        <ChevronDown size={16} aria-hidden="true" />
      </span>
    </Field>
    {current && <p className="hint">{!voices.enabledProviders.includes(current.id) ? t.serviceOff
      : current.missing.length ? t.credentialsMissing : t.cloudPreview}</p>}
    {customFish && <Field label={t.fishId} hint={t.fishIdHint}>
      <input spellCheck={false} value={value.slice(5)} onChange={event => onChange('fish:' + event.target.value.trim())} />
    </Field>}
    {voices.nativeError && <p className="field-error" role="alert">{t.nativeError} · {voices.nativeError}</p>}
    {voices.edge === null && <button type="button" className="text-button" disabled={voices.edgeLoading} onClick={voices.loadEdge}>
      <Cloud size={16} />{voices.edgeLoading ? t.loadingEdge : t.loadEdge}
    </button>}
    {voices.edgeError && <p className="field-error" role="alert">{t.edgeError} · {voices.edgeError}</p>}
    {voices.fishError && <p className="field-error" role="alert">{t.fishError} · {voices.fishError}</p>}
  </div>;
}

export function ReplacementEditor({items, onChange}: {items: Replacement[]; onChange: (items: Replacement[]) => void}) {
  const t = useMessages();
  function update(id: string, change: Partial<Replacement>) {
    onChange(items.map(item => item.id === id ? {...item, ...change} : item));
  }
  return <div className="replacement-editor">
    {items.map((item, index) => <div className="replacement-row" key={item.id}>
      <input aria-label={`${t.original} ${index + 1}`} placeholder={t.originalExample} value={item.original} onChange={event => update(item.id, {original: event.target.value})} />
      <span aria-hidden="true">→</span>
      <input aria-label={`${t.reading} ${index + 1}`} placeholder={t.readingExample} value={item.reading} onChange={event => update(item.id, {reading: event.target.value})} />
      <button type="button" className="icon-button" aria-label={`${t.deleteReading} ${index + 1}`} onClick={() => onChange(items.filter(row => row.id !== item.id))}><X size={16} /></button>
    </div>)}
    <button type="button" className="button button-small" onClick={() => onChange([...items, replacement()])}><Plus size={16} />{t.addReading}</button>
  </div>;
}

export function Switch({label, hint, checked, disabled, onChange}: {label: string; hint?: string; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void}) {
  const id = useId();
  return <div className="switch-row">
    <label htmlFor={id}><strong>{label}</strong>{hint && <span className="hint" id={`${id}-hint`}>{hint}</span>}</label>
    <input id={id} className="switch" type="checkbox" role="switch" checked={checked} disabled={disabled} aria-describedby={hint ? `${id}-hint` : undefined}
      onChange={event => onChange(event.target.checked)} />
  </div>;
}
