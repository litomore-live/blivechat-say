import {useContext, useEffect, useRef, useState} from 'react';
import {ChevronLeft, ChevronRight, History, MessageSquare, RefreshCw, Search} from 'lucide-react';
import {LocaleContext, messages} from './i18n';
import {CopyName} from './copy-name';
import {Field} from './fields';
import {errorText, request, type EventKey} from './settings';

type LogType = EventKey | 'system';
type Entry = {id: number; time: number; room: number | null; author: string} & (
  {type: EventKey; content: string} |
  {type: 'system'; content: 'connected' | 'disconnected' | 'reconnecting' | 'speechFailed';
    details?: {reason: string; reasonEn?: string; message: string}}
);
type Result = {entries: Entry[]; more: boolean};
const types: LogType[] = ['text', 'superChat', 'paidGift', 'freeGift', 'member', 'enter', 'follow', 'like', 'share', 'system'];
const initial = {type: '', q: '', from: '', until: ''};

function localMinute(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function timeRange(period: 'logToday' | 'logYesterday' | 'logHour') {
  const start = new Date();
  if (period === 'logHour') return {from: localMinute(new Date(start.getTime() - 3600000)), until: localMinute(start)};
  start.setHours(0, 0, 0, 0);
  if (period !== 'logYesterday') return {from: localMinute(start), until: ''};
  const end = new Date(start.getTime() - 60000);
  start.setDate(start.getDate() - 1);
  return {from: localMinute(start), until: localMinute(end)};
}

export function HistoryPanel() {
  const locale = useContext(LocaleContext);
  const t = messages[locale];
  const [filters, setFilters] = useState(initial);
  const [cursors, setCursors] = useState<string[]>([]);
  const [page, setPage] = useState<Result & {query: string}>();
  const [error, setError] = useState<Error | null>(null);
  const [live, setLive] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const {type, q, from, until} = filters;
  const params = new URLSearchParams(cursors.at(-1));
  if (type) params.set('type', type);
  if (q.trim()) params.set('q', q.trim());
  if (from) params.set('from', String(Date.parse(from)));
  if (until) params.set('until', String(Date.parse(until) + 60000));
  const invalid = Boolean(from && until && from > until);
  const query = params.toString();
  const result = page?.query === query ? page : undefined;
  const canFollow = !cursors.length && !until;
  const follow = live && canFollow;

  function filter(changes: Partial<typeof initial>) {
    setFilters({...filters, ...changes});
    setCursors([]);
  }

  useEffect(() => {
    setError(null);
    if (list.current) list.current.scrollTop = 0;
  }, [query]);

  useEffect(() => {
    if (invalid) return;
    let stopped = false;
    async function load() {
      try {
        const data = await request<Result>(`history?${query}`);
        if (!stopped) {
          setPage({...data, query});
          setError(null);
        }
      } catch (cause) {
        if (!stopped) setError(cause as Error);
      }
    }
    const timer = window.setTimeout(load, q.trim() ? 250 : 0);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [query, invalid, refresh, q]);

  useEffect(() => {
    if (!follow || invalid || (!result && !error)) return;
    // Keep the reader’s place while they scroll through older messages.
    const timer = window.setInterval(() => {
      if (!document.hidden && !list.current?.scrollTop) setRefresh(value => value + 1);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [follow, invalid, result, error]);

  function older() {
    const last = result?.entries.at(-1);
    if (last) setCursors([...cursors, `beforeTime=${last.time}&beforeId=${last.id}`]);
  }

  return <section className="card history">
    <header className="card-header">
      <span className="card-icon"><History size={20} /></span>
      <div><h2>{t.history}</h2><p>{t.logHint}</p></div>
      <div className="log-actions">
        <label><input type="checkbox" checked={follow} disabled={!canFollow} onChange={e => setLive(e.target.checked)} />{t.logLive}</label>
        <button type="button" className="button button-small" onClick={() => setRefresh(value => value + 1)}><RefreshCw size={14} />{t.logRefresh}</button>
      </div>
    </header>
    <div className="log-fields">
      <Field label={t.logSearch}>
        <span className="viewer-search"><Search size={16} />
          <input type="search" maxLength={256} value={q} placeholder={t.logSearch} onChange={e => filter({q: e.target.value})} />
        </span>
      </Field>
      <Field label={t.logType}>
        <select value={type} onChange={e => filter({type: e.target.value})}>
          <option value="">{t.logAll}</option>
          {types.map(key => <option key={key} value={key}>{t[key]}</option>)}
        </select>
      </Field>
      <Field label={t.logFrom}><input type="datetime-local" value={from} onChange={e => filter({from: e.target.value})} /></Field>
      <Field label={t.logUntil}><input type="datetime-local" value={until} onChange={e => filter({until: e.target.value})} /></Field>
    </div>
    <div className="log-shortcuts">
      <button type="button" aria-pressed={type === 'text'} onClick={() => filter({type: type === 'text' ? '' : 'text'})}>
        <MessageSquare size={14} />{t.logChat}
      </button>
      {(['logHour', 'logToday', 'logYesterday'] as const).map(period =>
        <button type="button" key={period} onClick={() => filter(timeRange(period))}>{t[period]}</button>)}
      <button type="button" onClick={() => filter(initial)}>{t.logReset}</button>
    </div>
    {invalid ? <p className="field-error" role="alert">{t.logInvalid}</p> :
      error && <p className="field-error" role="alert">{t.logFailed} · {errorText(error, locale)}</p>}
    {!invalid && <div className="log-list" ref={list}>
      <div className="log-row log-head">
        <span>{t.logTime}</span><span>{t.logType}</span><span>{t.logAuthor}</span><span>{t.logContent}</span><span>{t.logRoom}</span>
      </div>
      {!result && !error && <p className="list-empty" role="status">{t.loading}</p>}
      {result?.entries.length === 0 && <div className="viewer-empty" role="status">{query ? t.logNoMatch : t.logEmpty}</div>}
      {result?.entries.map(entry => {
        const date = new Date(entry.time);
        const content = entry.type === 'system' ? t[entry.content] : entry.content || t.logActions[entry.type as keyof typeof t.logActions];
        const details = entry.type === 'system' ? entry.details : undefined;
        return <div key={entry.id} className="log-row">
          <time dateTime={date.toISOString()}>{localMinute(date).slice(0, 10)} <b>{date.toTimeString().slice(0, 8)}</b></time>
          <span className="log-tag" data-type={entry.type}>{t[entry.type]}</span>
          <span className="log-name">{entry.author
            ? <><bdi>{entry.author}</bdi><CopyName name={entry.author} /></> : '—'}</span>
          <div className="log-content">{details ? <>
            <strong>{content} · {locale === 'en' && details.reasonEn || details.reason}</strong>
            <br /><bdi>{details.message}</bdi>
          </> : <bdi>{content}</bdi>}</div>
          <span className="log-room">{entry.room ? '#' + entry.room : '—'}</span>
        </div>;
      })}
    </div>}
    <div className="log-pages">
      <button type="button" className="button button-small" disabled={!cursors.length} onClick={() => setCursors(cursors.slice(0, -1))}>
        <ChevronLeft size={16} />{t.logPrev}</button>
      <span>{t.logPage(cursors.length + 1)}</span>
      <button type="button" className="button button-small" disabled={!result?.more} onClick={older}>
        {t.logNext}<ChevronRight size={16} /></button>
    </div>
  </section>;
}
