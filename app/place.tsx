import { useEffect, useRef, useState } from 'react';
import { Check, Flag, Navigation, Search } from 'lucide-react';
import type { Place } from '../shared/model.ts';

export async function post<T>(url: string, payload: unknown, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal,
  });
  if (response.status === 503) throw new Error('高德实时服务尚未配置。');
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('服务暂时不可用，请稍后重试。');
  const body = await response.json();
  signal.throwIfAborted();
  if (!response.ok) throw new Error(body.error ?? '请求失败，请重试。');
  return body as T;
}

export function PlaceField({ label, text, place, enabled, onChange, onSelect }: {
  label: string; text: string; place: Place | null; enabled: boolean;
  onChange: (value: string) => void; onSelect: (place: Place) => void;
}) {
  const field = useRef<HTMLDivElement>(null);
  const [choices, setChoices] = useState<Place[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  const [searchedText, setSearchedText] = useState('');
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !field.current?.contains(event.target)) setOpen(false);
    }
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
    };
  }, [open]);

  async function search() {
    if (!enabled) return;
    const query = text.trim();
    if (query.length < 2) { setMessage('请至少输入两个字符。'); return; }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setChoices([]);
    setOpen(true);
    setSearchedText(text);
    setBusy(true);
    setMessage('');
    try {
      const { places } = await post<{ places: Place[] }>('/api/places', { keyword: query }, controller.signal);
      setChoices(places);
      setMessage(places.length ? '' : '没有找到地点，请换一个名称。');
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : '地点搜索失败。');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <div ref={field} className="place-field" onKeyDown={event => {
    if (event.key === 'Escape') setOpen(false);
  }}>
    <div className="place-entry">
      <label className="place-input-label">
        <span className={`field-point ${label === '终点' ? 'point-end' : ''}`}>{label === '终点' ? <Flag size={16} /> : <LocateStart />}</span>
        <span className="place-content">
          <span className="field-label">{label}</span>
          <input aria-label={label} maxLength={60} placeholder={`输入${label}地址或地标`} value={text} enterKeyHint="search" onFocus={() => setOpen(true)} autoComplete="off"
            onChange={(event) => {
              request.current?.abort();
              setBusy(false); setChoices([]); setMessage(''); setOpen(false);
              onChange(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void search(); }
            }} />
        </span>
      </label>
      {place && !busy && <Check className="place-selected" aria-label="已选" size={16} />}
      <button type="button" className="place-search" onClick={() => void search()} aria-label={`搜索${label}`} disabled={busy || !enabled}>
        <Search size={17} />
      </button>
    </div>
    {message && <small className="place-message" role="status">{message}</small>}
    {open && text === searchedText && busy && <small className="place-message" role="status">正在查询高德地点…</small>}
    {open && text === searchedText && choices.length > 0 && <ul className="place-results" aria-label={`${label}候选`}>
      {choices.map((choice) => <li key={choice.id}><button type="button" onClick={() => {
        onSelect(choice); setOpen(false); setChoices([]);
      }}><strong>{choice.name}</strong>{choice.address && <small>{choice.address}</small>}</button></li>)}
    </ul>}
  </div>;
}

function LocateStart() {
  return <Navigation size={16} />;
}
