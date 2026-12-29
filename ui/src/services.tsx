import {useContext, useRef, useState} from 'react';
import {AudioLines, Check, Clock3, Plus, Trash2, ChevronRight, Cloud, ExternalLink, Headphones, KeyRound, Monitor, Play, Radio, Settings2} from 'lucide-react';
import {LocaleContext, messages} from './i18n';
import {CopyButton} from './copy-name';
import {Field, NumberField, Switch, type VoiceOptions} from './fields';
import {Card, PreviewResult, usePreview, type PanelProps} from './panels';
import {errorText, isDemo, request, type Provider, type Snapshot} from './settings';

const descriptions: Record<string, [string, string]> = {
  native: ['Installed voices speak locally. No account or network needed.', '使用本机已安装的语音，无需注册或联网。'],
  edge: ['Install the Edge TTS helper, then load voices. Text goes to Microsoft.', '安装 Edge TTS 依赖后即可加载音色，无需注册。文本会发送给微软。'],
  fish: ['Free API under fair use for development. Separate from website credits.', 'API 免费模型，适用开发测试和公平使用限制。与网页积分分开计算。'],
  google: ['Monthly free allowance varies by voice. Billing must be enabled and overages are charged.', '按音色提供每月免费量。需要开通结算，超出额度自动计费。'],
  azure: ['F0 includes 500,000 billing characters monthly. Check licensing before broadcasting. Use a region such as eastasia.', 'F0 每月含 50 万计费字符，直播前请确认授权。区域填写如 eastasia。'],
  elevenlabs: ['Monthly credits. Voice availability depends on your plan. Free output requires attribution and is noncommercial.', '每月提供积分。可用音色取决于套餐，免费生成内容仅限非商用，发布时需要署名。'],
  xfyun: ['500 calls per day for trial use. Use the API Password from the online TTS console.', '在线语音合成每天可试用 500 次。请使用控制台中的 APIPassword。'],
  volc: ['Trial pack with an expiry date. Check the console for usage and billing. Use the new console API key.', '限期试用礼包，额度与付费设置以控制台为准。使用新版控制台的 API Key。'],
  tencent: ['One-time trial pack for eligible voices. Check the console before enabling pay-as-you-go.', '可领取一次性限时资源包。请确认音色适用范围及后付费设置。'],
  aliyun: ['Limited trial. Use a Shanghai project and renew your token when it expires.', '限期试用。使用上海地域项目，访问令牌过期后需要更新。'],
  minimax: ['Pay as you go in mainland China. No recurring free API quota confirmed.', '国内站按量付费，未确认有固定免费 API 额度。'],
  mimo: ['Free for a limited time with a standard MiMo API key. Up to 100 requests per minute per account for this model. Preset voices only.',
    '限时免费，需使用小米 MiMo 普通 API Key。同一账号下该模型每分钟最多 100 次请求，仅支持预置音色。'],
};

function estimate(id: string, sample: string, zh: boolean) {
  const count = Array.from(sample).length;
  const weighted = count + (sample.match(/\p{Script=Han}/gu)?.length ?? 0);
  const units = (n: number, cn: string, en: string) => n + ' ' + (zh ? cn : en);
  if (id === 'mimo') return sample.trim() ? units(1, '次请求', 'request') : units(0, '次请求', 'requests');
  if (id === 'fish') return units(new TextEncoder().encode(sample).length, '字节', 'bytes');
  if (id === 'elevenlabs') return units(count ? Math.max(1, count / 2) : 0, '积分', 'credits');
  if (id === 'xfyun' || id === 'aliyun') return units(id === 'aliyun' ? Math.ceil(weighted / 100) : Number(count > 0), '次', 'calls');
  return units(['azure', 'minimax'].includes(id) ? weighted : count, '字符', 'characters');
}

const names: Record<string, string> = {volc: '火山引擎', xfyun: '科大讯飞', tencent: '腾讯云', aliyun: '阿里云', mimo: '小米 MiMo'};
type Props = PanelProps & {snapshot: Snapshot; voices: VoiceOptions; toggleFish: (enabled: boolean) => void};

export function ServicesPanel({draft, change, snapshot, voices, toggleFish}: Props) {
  const locale = useContext(LocaleContext);
  const zh = locale === 'zh-CN';
  const t = messages[locale];
  const [selected, select] = useState('fish');
  const [customSample, setSample] = useState<string>();
  const sample = customSample ?? t.sample;
  const detail = useRef<HTMLDivElement>(null);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const local: Provider = {id: 'native', name: t.native, model: snapshot.platform === 'win32' ? 'Windows' : 'macOS',
    docs: '', env: [], missing: [], voices: [{name: '', displayName: t.useSystemVoice}, ...voices.native]};
  const edge: Provider = {id: 'edge', name: 'Microsoft Edge', model: 'Edge TTS', env: [], missing: [], voices: voices.edge ?? [],
    docs: 'https://github.com/litomore-live/voices/blob/main/CONTRIBUTING.md#edge-online-voices'};
  const services = [local, edge, ...voices.providers.map(item => ({
    ...item, name: zh ? names[item.id] ?? item.name : item.name, voices: item.id === 'fish' ? voices.fish : item.voices,
  }))];
  const service = services.find(item => item.id === selected) ?? local;
  const {id, name, model, env, missing, docs} = service;
  const fish = id === 'fish';
  const noCredentials = !env.length;
  const timeout = fish ? draft.fishAudioTimeoutSeconds : draft.providerTimeoutSeconds[id];
  const shortWait = draft.maxAgeSeconds !== null && timeout !== null && draft.maxAgeSeconds < timeout;
  const enabled = (key: string) => key === 'fish' ? draft.fishAudioEnabled : draft.enabledProviders.includes(key);
  const active = noCredentials || enabled(id);
  const commandsAllowed = fish ? draft.allowFishAudioVoiceCommands : draft.voiceCommandProviders.includes(id);
  const saved = noCredentials || fish || snapshot.config.enabledProviders.includes(id);
  const options = service.voices.filter(item => item.enabled !== false).map(item => ({
    key: item.identifier || item.name, label: [item.displayName || item.name, item.languageCode ?? item.language].filter(Boolean).join(' · '),
  }));
  const pick = options.find(item => item.key === choices[id]) ?? options.find(item => item.key === draft.default.voice) ?? options[0];
  const voice = pick?.key ?? '';
  const nativeExample = voices.native.find(item => item.enabled !== false);
  const example = id === 'native' ? nativeExample?.displayName || nativeExample?.name
    : id === 'edge' ? 'edge:zh-CN-XiaoxiaoNeural' : fish ? 'fish:default' : options[0]?.key;
  const command = voice && active && commandsAllowed ? '/voice ' + voice : '';
  const preview = usePreview({...draft, default: {...draft.default, voice}});
  const gain = id === 'native' || id === 'edge' || id === 'fish' ? draft.default.playbackGains[id] : 1;
  const muted = snapshot.platform === 'win32' ? draft.default.volume === 0 : gain === 0;
  const previewHint = !active ? t.serviceOff
    : !saved ? (zh ? '请先保存启用设置，再试听。' : 'Save this change before previewing.')
    : missing.length ? t.credentialsMissing : muted ? t.mutedHint : '';
  const status = (item: Provider) => !item.env.length ? (zh ? '免密钥' : 'No key')
    : item.missing.length ? (zh ? '缺凭据' : 'Missing') : (zh ? '已配置' : 'Configured');
  function toggle(on: boolean) {
    if (fish) return toggleFish(on);
    change({enabledProviders: on ? [...draft.enabledProviders, id] : draft.enabledProviders.filter(key => key !== id)});
  }

  function toggleCommands(on: boolean) {
    if (fish) return change({allowFishAudioVoiceCommands: on});
    const ids = draft.voiceCommandProviders;
    change({voiceCommandProviders: on ? [...ids, id] : ids.filter(key => key !== id)});
  }

  function choose(key: string) {
    select(key);
    if (window.matchMedia('(max-width: 800px)').matches) {
      requestAnimationFrame(() => detail.current?.scrollIntoView({block: 'start'}));
    }
  }

  return <div className="services-layout">
    <Card title={t.services} icon={<Radio size={18} />} className="service-directory">
      {[true, false].map(noKey => <div key={String(noKey)}>
        <h3>{noKey ? (zh ? '无需 API Key' : 'No API key needed') : (zh ? '需要 API Key 或其他凭据' : 'API key or credentials required')}</h3>
        {services.filter(item => (item.env.length === 0) === noKey).map(item =>
          <button key={item.id} type="button" aria-pressed={item.id === id} onClick={() => choose(item.id)}>
            {!item.env.length ? <Monitor size={16} /> : <span className={'service-light' + (enabled(item.id) ? ' on' : '')} />}
            <strong>{item.name}</strong>
            <small className={item.missing.length ? 'missing' : ''}>{status(item)}</small>
            <ChevronRight size={15} />
          </button>)}
      </div>)}
    </Card>
    <div className="stack service-detail" ref={detail}>
      <Card title={name} icon={noCredentials ? <Monitor size={18} /> : <Cloud size={18} />} hint={model}>
        <div className="service-summary">
          <p>{descriptions[id][zh ? 1 : 0]}</p>
          {docs && <a className="text-button" href={docs} rel="noreferrer" target="_blank">{zh ? '官方文档' : 'Documentation'}<ExternalLink size={14} /></a>}
        </div>
        {!noCredentials && <Switch label={zh ? '启用 ' + name : 'Enable ' + name} checked={active} onChange={toggle}
          hint={fish ? t.enableFishHint : zh ? '保存后生效。关闭时保留分配，改用默认或系统音色。' : 'Save to apply. Disabled assignments use the default or system voice.'} />}
        <Switch label={t.allowVoiceCommands(name)} checked={commandsAllowed} disabled={!active}
          hint={active ? t.voiceCommandsHint : t.enableForCommands} onChange={toggleCommands} />
        <div className="hint voice-command-guide">
          <span>{id === 'native' ? t.noVoicePrefix : <>{t.voicePrefix} <code>{id}:</code>{fish && ' ' + t.fishSuffix}</>}</span>
          {example && <span>{t.commandExample} <code>/voice {example}</code></span>}
        </div>
        {!noCredentials && <div className="service-credentials">
          <strong><KeyRound size={15} />{env.some(key => key.endsWith('_API_KEY') || key === 'AZURE_SPEECH_KEY')
            ? (zh ? '需要 API Key' : 'API key required') : (zh ? '需要服务凭据' : 'Credentials required')}
            {zh ? ' · 后台环境变量' : ' · Host environment variables'}</strong>
          <div>{env.map(key => <code key={key} className={missing.includes(key) ? 'missing' : ''}>
            {missing.includes(key) ? <KeyRound size={13} /> : <Check size={13} />}{key}</code>)}</div>
          <p className="hint">{isDemo
            ? zh ? '这里展示的是示例凭据状态，演示不读取任何密钥。' : 'Credential states are examples. The demo reads no keys.'
            : zh ? '在启动插件和控制台的环境中设置后重启。这里只检测变量是否存在，不验证密钥或余额。'
            : 'Set these before starting the plugin and console, then restart. Presence only, no key or balance check.'}</p>
        </div>}
      </Card>
      <Card title={t.preview} icon={<Headphones size={18} />} hint={id === 'native' ? t.localAudio : t.previewProvider(name)}>
        {id === 'edge' && !voices.edge && <button type="button" className="button" disabled={voices.edgeLoading} onClick={voices.loadEdge}>
          <Cloud size={16} />{voices.edgeLoading ? t.loadingEdge : t.loadEdge}
        </button>}
        {id === 'edge' && voices.edgeError && <p className="field-error">{voices.edgeError}</p>}
        {id === 'native' && voices.nativeError && <p className="field-error">{voices.nativeError}</p>}
        {pick && <div className="service-test">
          <Field label={t.voiceLabel} hint={command ? undefined : voice || t.useSystemVoice}>
            <select value={voice} onChange={event => setChoices({...choices, [id]: event.target.value})}>
              {options.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
            </select>
          </Field>
          {command && <div className="service-command">
            <code>{command}</code>
            <CopyButton key={command} text={command} label={t.copyCommand} confirmation={t.commandCopied} />
          </div>}
          {!noCredentials && !service.presetsOnly && <CustomVoices key={id} service={service} draft={draft} change={change}
            selectedVoice={voice} sample={sample} preview={preview} canPlay={!previewHint && !preview.playing && !!sample.trim()}
            selectVoice={key => setChoices({...choices, [id]: key})} />}
          <Field label={t.sampleText}><textarea rows={2} value={sample} onChange={event => setSample(event.target.value)} /></Field>
          <div className="preview-footer">
            <button className="button primary" type="button" disabled={!!previewHint || preview.playing || !sample.trim()} onClick={() => preview.play(sample, voice)}>
              {preview.playing ? <AudioLines size={16} /> : <Play size={16} fill="currentColor" />}{preview.playing ? t.playing : t.play}</button>
            <button className="button" type="button" disabled={!active || draft.default.voice === voice}
              onClick={() => change({default: {...draft.default, voice}})}><Settings2 size={16} />
              {draft.default.voice === voice ? t.defaultVoice : zh ? '设为默认音色' : 'Set as default'}</button>
            {!noCredentials && <span className="hint">{zh ? '原文预估 ' : 'Estimated input · '}{estimate(id, sample, zh)}</span>}
          </div>
          {previewHint && <p className="hint">{previewHint}</p>}
          <PreviewResult state={preview.state} text={sample} voiceId={voice} />
        </div>}
      </Card>
      {id !== 'native' && <Card title={t.timeouts} icon={<Clock3 size={18} />}>
        <div className="field-grid">
          <NumberField label={t.serviceTimeout} value={timeout} min={1} max={2147483} hint={t.serviceTimeoutHint}
            onChange={value => change(fish ? {fishAudioTimeoutSeconds: value}
              : {providerTimeoutSeconds: {...draft.providerTimeoutSeconds, [id]: value}})} />
          <NumberField label={t.queueWait} value={draft.maxAgeSeconds} min={1} hint={shortWait ? t.queueWaitShort : t.queueWaitHint}
            onChange={maxAgeSeconds => change({maxAgeSeconds})} />
        </div>
      </Card>}
    </div>
  </div>;
}

function CustomVoices({service, draft, change, sample, preview, canPlay, selectedVoice, selectVoice}: PanelProps & {
  service: Provider; selectedVoice: string; sample: string; preview: ReturnType<typeof usePreview>; canPlay: boolean; selectVoice: (voice: string) => void;
}) {
  const locale = useContext(LocaleContext);
  const zh = locale === 'zh-CN';
  const t = messages[locale];
  const [input, setInput] = useState('');
  const [name, setName] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [error, setError] = useState<Error>();
  const fish = service.id === 'fish';
  const prefix = service.id + ':';
  const raw = input.trim();
  const key = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw;
  const id = fish ? key.toLowerCase() : key;
  const voice = prefix + id;
  const exists = service.voices.some(item => item.name === voice);
  const invalid = fish && !!id && !/^[a-f0-9]{32}$/u.test(id);
  const valid = !!id && !invalid;
  const entries = fish ? Object.entries(draft.fishAudioVoices)
    : draft.customProviderVoices.filter(item => item.startsWith(prefix))
      .map(item => [item.slice(prefix.length), draft.providerVoiceNames[item]]);
  const idLabel = fish ? 'Model ID' : 'Voice ID';

  async function getName() {
    setError(undefined);
    setLookingUp(true);
    try {
      const {title} = await request<{title: string}>('fish-model?id=' + id);
      setName(title);
    } catch (error) {
      setError(error as Error);
    } finally {
      setLookingUp(false);
    }
  }

  function add() {
    if (!valid || exists || lookingUp) return;
    const label = name.trim();
    if (fish) change({fishAudioVoices: {...draft.fishAudioVoices, [id]: label}});
    else change({
      customProviderVoices: [...draft.customProviderVoices, voice],
      providerVoiceNames: label ? {...draft.providerVoiceNames, [voice]: label} : draft.providerVoiceNames,
    });
    selectVoice(voice);
    setInput('');
    setName('');
    setError(undefined);
  }

  function remove(key: string) {
    if (fish) {
      const models = {...draft.fishAudioVoices};
      delete models[key];
      change({fishAudioVoices: models});
    } else {
      const names = {...draft.providerVoiceNames};
      delete names[prefix + key];
      change({providerVoiceNames: names, customProviderVoices: draft.customProviderVoices.filter(item => item !== prefix + key)});
    }
  }

  return <details className="service-custom">
    <summary>{zh ? '管理自定义音色 ID' : 'Manage custom voice IDs'}{entries.length > 0 && ' (' + entries.length + ')'}</summary>
    <form onSubmit={event => { event.preventDefault(); add(); }}>
      <div className="field-grid">
        <Field label={idLabel}>
          <input value={input} autoComplete="off" spellCheck={false} disabled={lookingUp}
            placeholder={zh ? '无需前缀，请勿粘贴密钥' : 'Voice ID only, never a secret'} aria-label={idLabel}
            onChange={event => { setInput(event.target.value); setError(undefined); }} />
        </Field>
        <Field label={t.displayName}>
          <input value={name} disabled={lookingUp} autoComplete="off" onChange={event => setName(event.target.value)} />
        </Field>
      </div>
      <div className="custom-actions">
        <button type="submit" className="button button-small" disabled={!valid || exists || lookingUp}><Plus size={15} />{t.addVoice}</button>
        <button type="button" className="button button-small" disabled={!canPlay || !valid}
          onClick={() => preview.play(sample, voice)}><Play size={14} />{t.previewId}</button>
        {fish && <button type="button" className="button button-small" onClick={getName}
          disabled={!draft.fishAudioEnabled || !!service.missing.length || lookingUp || !valid}>
          {lookingUp ? t.fetchingName : t.getName}
        </button>}
      </div>
      {invalid && <p className="field-error">{t.invalidId}</p>}
      {exists && <p className="hint">{t.duplicateId}</p>}
      {error && <p className="field-error" role="alert">{errorText(error, locale)} {t.manualName}</p>}
      {id && selectedVoice !== voice && <PreviewResult state={preview.state} text={sample} voiceId={voice} />}
    </form>
    {entries.map(([key, label]) => <div key={key} className="custom-voice">
      <button type="button" className="custom-voice-choice" aria-pressed={selectedVoice === prefix + key}
        onClick={() => selectVoice(prefix + key)}>
        <span>{label && <strong>{label}</strong>}<code>{key}</code></span>
        {selectedVoice === prefix + key && <Check size={16} aria-hidden="true" />}
      </button>
      <button type="button" className="button button-small" disabled={!canPlay} aria-label={t.preview + ' ' + (label || key)}
        onClick={() => { selectVoice(prefix + key); void preview.play(sample, prefix + key); }}>
        <Play size={14} />{t.preview}
      </button>
      <button type="button" className="text-button danger" aria-label={t.remove + ' ' + (label || key)}
        onClick={() => remove(key)}><Trash2 size={14} />{t.remove}</button>
    </div>)}
  </details>;
}
