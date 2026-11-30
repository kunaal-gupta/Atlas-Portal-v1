import { LoaderCircle, MapPin, Search } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { getAddressSuggestions } from '../api/cityData';

export default function PropertyAddressSearch({ searching, search, initialAddress = '' }: {
  initialAddress?: string; searching: boolean; search: (address: string) => void;
}) {
  const id = useId();
  const [address, setAddress] = useState(initialAddress);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [cursor, setCursor] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [next, setNext] = useState<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable' | 'error'>('loading');
  const term = address.trim();
  const expanded = open && term.replace(/[^\p{L}\p{N}]/gu, '').length >= 3;

  useEffect(() => {
    if (!expanded) return;
    const request = new AbortController();
    const timer = window.setTimeout(() => {
      getAddressSuggestions(term, cursor, request.signal).then(result => {
        if (request.signal.aborted) return;
        setSuggestions(current => cursor ? [...new Set([...current, ...result.addresses])] : result.addresses);
        setNext(result.next_after);
        setStatus(result.available ? 'ready' : 'unavailable');
      }).catch(() => {
        if (!request.signal.aborted) setStatus('error');
      });
    }, cursor ? 0 : 250);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [term, cursor, expanded, attempt]);

  useEffect(() => {
    if (expanded && active >= 0) document.getElementById(`${id}-option-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, expanded, id]);

  function resetSuggestions() {
    setActive(-1);
    setCursor('');
    setNext(null);
    setSuggestions([]);
    setStatus('loading');
  }

  function choose(value: string) {
    setAddress(value);
    setOpen(false);
    resetSuggestions();
    search(value);
  }

  return <form className="mt-3 flex items-start gap-2"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onSubmit={event => {
      event.preventDefault();
      if (!searching && term) choose(expanded && active >= 0 ? suggestions[active] : term);
    }}>
    <div className="relative z-20 min-w-0 flex-1">
      <input required role="combobox" aria-label="Edmonton address" aria-autocomplete="list"
        aria-expanded={expanded} aria-controls={expanded ? id : undefined}
        aria-activedescendant={expanded && active >= 0 ? `${id}-option-${active}` : undefined}
        autoComplete="off" placeholder="Street number or street name" value={address} maxLength={90}
        className="min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900"
        onFocus={() => { if (!open) { resetSuggestions(); setOpen(true); } }}
        onChange={event => { setAddress(event.target.value); resetSuggestions(); setOpen(true); }}
        onKeyDown={event => {
          if (event.key === 'Escape') { setOpen(false); setActive(-1); return; }
          if (!expanded || !suggestions.length || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
          event.preventDefault();
          setActive(index => event.key === 'ArrowDown'
            ? (index + 1) % suggestions.length
            : index <= 0 ? suggestions.length - 1 : index - 1);
        }} />
      {expanded && <div className="absolute inset-x-0 top-full mt-1 rounded-lg border border-slate-200 bg-white p-1 shadow-lg dark:border-slate-700 dark:bg-slate-900">
        <ul id={id} role="listbox" aria-label="Property address suggestions" className="max-h-64 overflow-y-auto">
          {suggestions.map((value, index) => <li key={value} id={`${id}-option-${index}`}
            role="option" aria-selected={index === active}
            onMouseDown={event => event.preventDefault()} onClick={() => choose(value)}
            className={`flex min-h-10 cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-indigo-50 dark:hover:bg-indigo-950 ${index === active ? 'bg-indigo-50 dark:bg-indigo-950' : ''}`}>
            <MapPin aria-hidden="true" className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-300" />
            <span className="break-words">{value}</span>
          </li>)}
        </ul>
        {status === 'loading' ? <p role="status" className="flex items-center gap-2 px-2 py-2 text-xs text-slate-500">
          <LoaderCircle aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />Searching addresses…
        </p> : status === 'error' || status === 'unavailable' || !suggestions.length ? <p role="status" className="px-2 py-2 text-xs text-slate-500">
          {status === 'error' ? 'Address suggestions could not be loaded.' : status === 'unavailable' ? 'No property records have been published yet.' : 'No matching addresses.'}
        </p> : null}
        {(next || status === 'error') && status !== 'loading' && <button type="button" onClick={() => { setStatus('loading'); setCursor(next ?? ''); setAttempt(value => value + 1); }}
          className="w-full border-t border-slate-200 px-2 py-2 text-left text-xs font-semibold text-indigo-700 hover:underline dark:border-slate-700 dark:text-indigo-300">
          {status === 'error' ? 'Retry loading addresses' : 'Show more addresses'}
        </button>}
      </div>}
    </div>
    <button type="submit" disabled={searching} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-indigo-700 px-3 text-sm font-semibold text-white">
      <Search aria-hidden="true" className="h-4 w-4" />{searching ? 'Searching…' : 'Search'}
    </button>
  </form>;
}
