import {memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent} from 'react';
import {ArrowLeft, Check, Headphones, LocateFixed, LockKeyhole, Plus, Search, Trash2, UsersRound, VolumeX, X} from 'lucide-react';
import {displayVoice, Field, NumberField, ReplacementEditor, Switch, VoicePicker, type VoiceOptions} from './fields';
import {PreviewForm, type PanelProps} from './panels';
import type {Draft, Snapshot, ViewerDraft, ViewerVoiceState} from './settings';
import {editViewerVoice, filters, filterViewers, viewerList, type Filter, type Viewer} from './viewer-list';

type Props = PanelProps & {
  baseline: Draft;
  voices: VoiceOptions;
  platform: Snapshot['platform'];
  viewerState: ViewerVoiceState | null;
  viewerError: string;
};

export function ViewersPanel(props: Props) {
  const {draft, change, baseline, voices, viewerState, viewerError} = props;
  const [selected, select] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('全部');
  const [adding, setAdding] = useState(false);
  const [detail, setDetail] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const locating = useRef(false);
  const viewers = useMemo(() => viewerList(draft, baseline, viewerState, voice => displayVoice(voice, voices)),
    [draft, baseline, viewerState, voices]);
  const visible = filterViewers(viewers, filter, query);
  const active = viewers.find(row => row.name === selected) ?? viewers[0];
  const name = active?.name ?? '';
  const exists = viewers.some(row => row.name === query);
  const changed = viewers.filter(row => row.changed).length;

  useEffect(() => {
    if (selected !== name) {
      select(name);
      if (selected) setDetail(false);
    }
  }, [name, selected]);

  useLayoutEffect(() => {
    if (locating.current) {
      list.current?.querySelector('button[aria-pressed=true]')?.scrollIntoView({block: 'nearest'});
      locating.current = false;
    } else if (list.current) list.current.scrollTop = 0;
  }, [filter, query, adding]);

  const choose = useCallback((value: string) => {
    select(value);
    setDetail(true);
  }, []);

  useLayoutEffect(() => {
    if (detail && back.current?.offsetWidth) back.current.focus({preventScroll: true});
  }, [detail]);

  function locate() {
    setDetail(false);
    if (!visible.includes(active)) {
      locating.current = true;
      setQuery('');
      setFilter('全部');
    } else {
      list.current?.querySelector('button[aria-pressed=true]')?.scrollIntoView({block: 'nearest'});
    }
  }

  function add() {
    if (!query.trim()) return;
    if (!exists) change({users: {...draft.users, [query]: {}}});
    locating.current = true;
    setAdding(false);
    setQuery('');
    setFilter('全部');
    choose(query);
  }

  function navigate(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || adding || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    const buttons = Array.from(list.current?.querySelectorAll('button') ?? []);
    const index = buttons.indexOf(event.target as HTMLButtonElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? buttons[index + 1] : index < 0 ? buttons.at(-1) : buttons[index - 1];
      (next ?? (index === 0 ? input.current : null))?.focus();
    } else if (event.key === 'Enter' && event.target === input.current && visible.length) {
      event.preventDefault();
      const match = visible.find(row => row.name === query) ?? visible[0];
      choose(match.name);
      buttons[visible.indexOf(match)]?.scrollIntoView({block: 'nearest'});
    }
  }

  return <div className={detail && active ? 'viewers-grid show-detail' : 'viewers-grid'}>
    <section className="directory" aria-label="观众名单" onKeyDown={navigate}>
      <div className="directory-tools">
        <div className="directory-title">
          <h2>观众名单 <span aria-live="polite">{visible.length !== viewers.length && `${visible.length} / `}{viewers.length} 人</span></h2>
          <button type="button" className="text-button" onClick={() => {setAdding(!adding); input.current?.focus();}}>
            {adding ? <><X size={16} />取消</> : <><Plus size={16} />添加</>}
          </button>
        </div>
        <form className="viewer-search" onSubmit={event => {event.preventDefault(); if (adding) add();}}>
          {!adding && <Search size={16} />}
          <input type={adding ? 'text' : 'search'} ref={input} value={query} onChange={event => setQuery(event.target.value)}
            placeholder={adding ? '输入原始昵称' : '搜索昵称、读音或音色'} aria-label={adding ? '观众昵称' : '搜索昵称、读音或音色'} />
          {adding && <button className="button button-small" disabled={!query.trim()}>{exists ? '选中' : '添加'}</button>}
        </form>
        <div className="viewer-filters" role="group" aria-label="筛选观众">
          {filters.map(item => <button key={item} type="button" aria-pressed={filter === item} onClick={() => setFilter(item)}>
            {item}{item === '未保存' && changed > 0 && <span> {changed}</span>}
          </button>)}
        </div>
        {viewerError && <p className="field-error" role="alert">{viewerError}</p>}
      </div>
      <ul className="viewer-list" ref={list}>
        {visible.map(row => <ViewerRow key={row.name} name={row.name} selected={row === active} changed={row.changed}
          voice={row.voiceName} locked={Boolean(row.user?.voice)} choose={choose}
          muted={row.ignoreAll ? '已忽略' : row.ignoreEnter ? '忽略进场' : row.user?.playbackGain === 0 ? '静音' : ''} />)}
        {!visible.length && <li className="list-empty">
          {query ? '没有匹配的观众' : filter === '未保存' ? '没有待保存的观众修改' : filter !== '全部' ? '暂无符合条件的观众'
            : viewerState || viewerError ? '暂无观众，可按原始昵称添加。' : '正在读取观众音色…'}
          {!adding && query.trim() && <button type="button" className="text-button" onClick={add}>
            {exists ? '定位这位观众' : '按此昵称添加观众'}
          </button>}
        </li>}
      </ul>
    </section>
    <section className="viewer-editor" aria-label="个人设置">
      <button type="button" ref={back} className="text-button viewer-back" onClick={() => setDetail(false)}><ArrowLeft size={16} />返回名单</button>
      {active ? <ViewerEditor key={name} {...props} row={active} locate={locate} /> :
        <div className="viewer-empty"><UsersRound size={34} />添加一位观众，即可设置个人播报规则。</div>}
    </section>
  </div>;
}

const ViewerRow = memo(function ViewerRow({name, selected, changed, voice, locked, muted, choose}: {
  name: string; selected: boolean; changed: boolean; voice: string; locked: boolean; muted: string; choose: (name: string) => void;
}) {
  return <li>
    <button type="button" aria-pressed={selected} onClick={() => choose(name)} title={`${name} · ${voice}`}>
      <span className="row-mark">{selected && <Check size={16} />}</span>
      <span className="row-name">{name}</span>
      {changed && <span className="status-dot dirty" aria-label="未保存" role="img" />}
      <span className={muted ? 'row-voice muted' : 'row-voice'}>
        {muted ? <VolumeX size={14} /> : locked && <LockKeyhole size={13} aria-label="已锁定" />}
        <span>{muted || voice}</span>
      </span>
    </button>
  </li>;
});

function ViewerEditor({row, draft, baseline, voices, change, viewerState, viewerError, platform, locate}: Props & {row: Viewer; locate: () => void}) {
  const {name, user, saved, live, personalVoice, ignoreAll, ignoreEnter} = row;
  const waiting = viewerError ? '暂不可用' : '读取中…';
  const current = saved?.voice || viewerState ? displayVoice(saved?.voice ?? live?.voice ?? baseline.default.voice, voices) : waiting;
  const limit = live?.limit ?? saved?.dailyVoiceChangeLimit ?? baseline.default.dailyVoiceChangeLimit;

  function update(settings: Partial<ViewerDraft>) {
    change({users: {...draft.users, [name]: {...user, ...settings}}});
  }

  function remove() {
    const users = {...draft.users};
    const voiceChanges = {...draft.voiceChanges};
    delete users[name];
    delete voiceChanges[name];
    change({users, voiceChanges});
  }

  function ignore(key: 'ignoredUsers' | 'ignoredEnterUsers', checked: boolean) {
    const next = new Set(draft[key]);
    if (checked) next.add(name);
    else next.delete(name);
    // Restore the original order when toggling back, so a reverted edit stays clean.
    const saved = baseline[key].filter(item => next.delete(item));
    change({[key]: [...saved, ...next]});
  }

  return <>
    <header className="viewer-heading">
      <span className="viewer-avatar" aria-hidden="true">{Array.from(name)[0]}</span>
      <div className="viewer-identity" aria-live="polite">
        <h2>{name}{row.changed && <small>{saved && !user ? '待移除个人规则' : '未保存'}</small>}</h2>
        <div className="hint">当前音色　{current}{saved?.voice && '（已锁定）'}<span>今日换音　{viewerState ? `${live?.usedToday ?? 0} / ${limit} 次` : waiting}</span></div>
      </div>
      <button type="button" className="text-button locate" onClick={locate}><LocateFixed size={16} />定位</button>
    </header>
    <div className="viewer-fields">
      <section>
        <h3>音色与音量</h3>
        <div className="field-grid">
          <div>
            <VoicePicker label="个人音色" empty="跟随默认音色" value={personalVoice} voices={voices}
              onChange={voice => change(editViewerVoice(draft, row, voice, Boolean(user?.voice && voice)))} />
            <Switch label="锁定音色" checked={Boolean(user?.voice)} disabled={!personalVoice}
              hint={user?.voice ? '观众和主播都无法用 /voice 换音。' : '观众可用 /voice 换音。在这里换音不扣次数。'}
              onChange={locked => change(editViewerVoice(draft, row, personalVoice, locked))} />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="viewer-gain">个人音量倍率</label>
            <span className="viewer-gain">
              <input type="range" aria-label="调整个人音量" min={0} max={2} step={0.05} value={user?.playbackGain ?? 1}
                onChange={event => update({playbackGain: event.target.valueAsNumber})} />
              <input type="number" id="viewer-gain" min={0} max={2} step="any" placeholder="1" value={user?.playbackGain ?? ''}
                onChange={event => update({playbackGain: event.target.value === '' ? undefined : event.target.valueAsNumber})} />
            </span>
            <span className="hint">{platform === 'win32' ? '0 到 2 倍，留空为 1。与默认音量相乘，最高为 100。' : '0 到 2 倍，留空为 1。与音色来源的音量相乘。'}</span>
          </div>
          <Field label="昵称读音"><input value={user?.spokenName ?? ''} placeholder="按原始昵称播报" onChange={event => update({spokenName: event.target.value || undefined})} /></Field>
          <NumberField label="每日换音次数" value={user?.dailyVoiceChangeLimit ?? null} min={0}
            placeholder={`继承全局设置（${draft.default.dailyVoiceChangeLimit ?? '—'}）`} onChange={value => update({dailyVoiceChangeLimit: value ?? undefined})} />
        </div>
        {user?.playbackGain === 0 ? <p className="viewer-preview hint">当前倍率为静音，调高后可试听。</p>
          : (user?.voice || viewerState) && <details className="viewer-preview">
            <summary className="text-button"><Headphones size={16} />试听个人音量</summary>
            <PreviewForm draft={draft} viewer={{name, voice: row.voice, playbackGain: user?.playbackGain}} />
          </details>}
      </section>
      <section>
        <h3>播报方式</h3>
        <Switch label="只读弹幕正文" hint="跳过「昵称说」，醒目留言和其他事件仍会播报昵称。"
          checked={user?.chatBodyOnly ?? false} onChange={chatBodyOnly => update({chatBodyOnly})} />
        <Switch label="仅忽略进场播报" checked={ignoreEnter} disabled={ignoreAll} onChange={checked => ignore('ignoredEnterUsers', checked)} />
        <Switch label="忽略所有播报" checked={ignoreAll} onChange={checked => ignore('ignoredUsers', checked)} />
      </section>
      <details>
        <summary>自定义读音（{user?.replacements?.length ?? 0}）</summary>
        <ReplacementEditor items={user?.replacements ?? []} onChange={replacements => update({replacements})} />
      </details>
      {user && <button type="button" className="text-button danger" onClick={remove}><Trash2 size={16} />移除个人规则</button>}
    </div>
  </>;
}
