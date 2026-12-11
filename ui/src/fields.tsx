import {useId, useState, type FormEvent, type ReactNode} from 'react';
import {ChevronDown, Cloud, Plus, X} from 'lucide-react';
import {replacement, type Replacement, type Voice} from './settings';

export type VoiceOptions = {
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

export function displayVoice(value: string, voices: VoiceOptions) {
  if (!value) return '系统默认音色';
  const fish = value.startsWith('fish:');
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
  const native = options(voices.native);
  const edge = options(voices.edge ?? []);
  const fish = options(voices.fish);
  const all = [...native, ...edge, ...fish];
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
          {native.length > 0 && <optgroup label="系统音色">{native.map(voice => <option key={voiceKey(voice)} value={voiceKey(voice)}>{voiceLabel(voice)}</option>)}</optgroup>}
          {edge.length > 0 && <optgroup label="Edge 在线音色">{edge.map(voice => <option key={voiceKey(voice)} value={voiceKey(voice)}>{voiceLabel(voice)}</option>)}</optgroup>}
          {(fish.length > 0 || customFish) && <optgroup label="Fish Audio 在线音色">
            {fish.map(voice => <option key={voiceKey(voice)} value={voiceKey(voice)}>{voiceLabel(voice)}</option>)}
            <option value="fish:">自定义音色</option>
          </optgroup>}
        </select>
        <ChevronDown size={16} aria-hidden="true" />
      </span>
    </Field>
    {customFish && <Field label="Fish Audio 音色 ID" hint="在 Fish Audio 的音色页面复制 Model ID。">
      <input spellCheck={false} value={value.slice(5)} onChange={event => onChange('fish:' + event.target.value.trim())} />
    </Field>}
    {voices.nativeError && <p className="field-error" role="alert">系统音色读取失败：{voices.nativeError}</p>}
    {voices.edge === null && <button type="button" className="text-button" disabled={voices.edgeLoading} onClick={voices.loadEdge}>
      <Cloud size={16} />{voices.edgeLoading ? '正在加载 Edge 音色…' : '加载 Edge 在线音色'}
    </button>}
    {voices.edgeError && <p className="field-error" role="alert">{voices.edgeError}</p>}
    {voices.fishError && <p className="field-error" role="alert">Fish Audio 音色读取失败：{voices.fishError}</p>}
  </div>;
}

export function ReplacementEditor({items, onChange}: {items: Replacement[]; onChange: (items: Replacement[]) => void}) {
  function update(id: string, change: Partial<Replacement>) {
    onChange(items.map(item => item.id === id ? {...item, ...change} : item));
  }
  return <div className="replacement-editor">
    {items.map((item, index) => <div className="replacement-row" key={item.id}>
      <input aria-label={`原文 ${index + 1}`} placeholder="原文，如 233" value={item.original} onChange={event => update(item.id, {original: event.target.value})} />
      <span aria-hidden="true">→</span>
      <input aria-label={`读音 ${index + 1}`} placeholder="读成，如 哈哈哈" value={item.reading} onChange={event => update(item.id, {reading: event.target.value})} />
      <button type="button" className="icon-button" aria-label={`删除读音 ${index + 1}`} onClick={() => onChange(items.filter(row => row.id !== item.id))}><X size={16} /></button>
    </div>)}
    <button type="button" className="button button-small" onClick={() => onChange([...items, replacement()])}><Plus size={16} />添加读音</button>
  </div>;
}

export function Switch({label, hint, checked, onChange}: {label: string; hint?: string; checked: boolean; onChange: (checked: boolean) => void}) {
  const id = useId();
  return <div className="switch-row">
    <label htmlFor={id}><strong>{label}</strong>{hint && <span className="hint" id={`${id}-hint`}>{hint}</span>}</label>
    <input id={id} className="switch" type="checkbox" role="switch" checked={checked} aria-describedby={hint ? `${id}-hint` : undefined}
      onChange={event => onChange(event.target.checked)} />
  </div>;
}

export function NameList({names, onChange, label}: {names: string[]; onChange: (names: string[]) => void; label: string}) {
  const [name, setName] = useState('');
  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || names.includes(name)) return;
    onChange([...names, name]);
    setName('');
  }
  return <div className="name-list">
    <form className="add-row" onSubmit={add}>
      <input aria-label={label} placeholder="输入观众的原始昵称" value={name} onChange={event => setName(event.target.value)} />
      <button className="button button-small" disabled={!name.trim() || names.includes(name)}><Plus size={16} />添加</button>
    </form>
    {names.length > 0 && <ul className="chips">{names.map((item, index) => <li key={`${index}-${item}`}>
      {item}<button type="button" aria-label={`移除 ${item}`} onClick={() => onChange(names.filter((_, i) => i !== index))}><X size={13} /></button>
    </li>)}</ul>}
  </div>;
}
