import { LoaderCircle, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import {
  getMunicipalExplorer, getNeighbourhoodPermits,
  type ExplorerData, type MunicipalRecord, type NeighbourhoodPermit, type NeighbourhoodResearch,
} from '../api/propertyIntelligence';
import { neighbourhoodLayers } from './neighbourhoodMapOptions';

const countFormat = new Intl.NumberFormat('en-CA');
const currency = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });
const dateFormat = new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Edmonton' });
const action = 'font-semibold text-indigo-700 hover:underline dark:text-indigo-300';

function Loading({ children }: { children: string }) {
  return <p role="status" className="flex items-center gap-2 py-2 text-xs text-slate-500 dark:text-slate-400">
    <LoaderCircle aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />{children}
  </p>;
}

export function NeighbourhoodPermitList({ name, kind, section, openPermit }: {
  name: string; kind: NeighbourhoodPermit; section: NeighbourhoodResearch['sections'][string];
  openPermit: (kind: NeighbourhoodPermit, id: number) => void;
}) {
  const heading = useId();
  const [records, setRecords] = useState<MunicipalRecord[]>(section.records);
  const [offset, setOffset] = useState<number | null>(section.records.length < section.count ? section.records.length : null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function loadMore() {
    if (offset === null || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setFailed(false);
    try {
      const page = await getNeighbourhoodPermits(name, kind, offset, controller.signal);
      if (controller.signal.aborted) return;
      setRecords(current => {
        const known = new Set(current.map(record => record.id));
        return [...current, ...page.records.filter(record => !known.has(record.id))];
      });
      setOffset(page.next_offset);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setLoading(false);
      }
    }
  }

  const { label, colour } = neighbourhoodLayers[kind];
  return <section aria-labelledby={heading} className="min-w-0 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
    <h4 id={heading} className="flex items-center gap-2 text-sm font-semibold">
      <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: colour }} />
      <span className="flex-1">{label}</span>{section.available && countFormat.format(section.count)}
    </h4>
    {!section.available ? <p className="mt-2 text-xs text-slate-500">City records are unavailable.</p>
      : !section.count ? <p className="mt-2 text-xs text-slate-500">No matching records.</p>
      : <>
        <div className={section.count > 6 ? 'mt-2 max-h-56 overflow-y-auto overscroll-contain' : 'mt-2'}
          role="region" aria-label={`${label} list`} tabIndex={section.count > 6 ? 0 : undefined}
          onScroll={event => {
            const list = event.currentTarget;
            if (!failed && list.scrollHeight - list.scrollTop - list.clientHeight < 64) void loadMore();
          }}>
          <ul className="divide-y divide-slate-100 dark:divide-slate-700">
            {records.map(record => <li key={record.id}>
              <button type="button" onClick={() => openPermit(kind, record.id)}
                className="block min-h-10 w-full rounded px-2 py-1.5 text-left text-xs hover:bg-slate-100 focus-visible:bg-slate-100 dark:hover:bg-slate-800 dark:focus-visible:bg-slate-800">
                <span className="block break-words font-semibold">{record.address || record.label || 'Permit'}</span>
                <span className="block text-slate-500 dark:text-slate-400">{[record.category, record.record_date, record.status].filter(Boolean).join(' · ')}</span>
              </button>
            </li>)}
          </ul>
          {loading && <Loading>Loading more permits…</Loading>}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span aria-live="polite">{failed ? 'More permits could not be loaded.' : `Showing ${countFormat.format(records.length)} of ${countFormat.format(section.count)}`}</span>
          {offset !== null && !loading && <button type="button" onClick={() => void loadMore()} className={action}>
            {failed ? 'Retry' : 'Load more'}
          </button>}
        </div>
      </>}
  </section>;
}

function formatValue(value: unknown, kind: string, id: string) {
  if (value == null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (kind === 'date' && typeof value === 'string' && Number.isFinite(Date.parse(value))) return dateFormat.format(new Date(value));
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'number' && id === 'construction_value') return currency.format(value);
  return String(value);
}

export function NeighbourhoodPermitDialog({ kind, id, close }: { kind: NeighbourhoodPermit; id: number; close: () => void }) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<ExplorerData | null>();
  useEffect(() => {
    const modal = dialog.current;
    if (modal && !modal.open) modal.showModal();
    const request = new AbortController();
    getMunicipalExplorer(kind, { record: String(id), include_geometry: '1' }, request.signal)
      .then(result => { if (!request.signal.aborted) setData(result); })
      .catch(() => { if (!request.signal.aborted) setData(null); });
    return () => request.abort();
  }, [kind, id]);

  const result = data?.results[0];
  const title = kind === 'building' ? 'Building permit' : 'Development permit';
  return <dialog ref={dialog} aria-labelledby={heading} onClose={close}
    className="m-auto max-h-[85dvh] w-[min(92vw,38rem)] max-w-none overflow-auto rounded-xl bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/55 dark:bg-slate-900 dark:text-slate-100">
    <header className="sticky top-0 flex items-start justify-between gap-3 border-b border-slate-200 bg-white px-5 py-4 dark:border-slate-700 dark:bg-slate-900">
      <div><h3 id={heading} className="font-semibold">{title}</h3>{result?.record.address && <p className="text-sm text-slate-500 dark:text-slate-400">{result.record.address}</p>}</div>
      <button type="button" aria-label="Close permit details" onClick={() => dialog.current?.close()}
        className="rounded-lg p-2 hover:bg-slate-100 dark:hover:bg-slate-800"><X aria-hidden="true" className="h-5 w-5" /></button>
    </header>
    <div className="px-5 py-3">
      {data === undefined ? <Loading>Loading permit details…</Loading> : !result
        ? <p role="status" className="py-2 text-sm text-slate-500">Permit details are unavailable.</p>
        : <dl className="divide-y divide-slate-100 text-sm dark:divide-slate-700">
          <div className="grid grid-cols-[1fr_2fr] gap-3 py-2"><dt>Record ID</dt><dd>{result.record.id}</dd></div>
          {data?.columns.map(({ id: field, kind: type }) => {
            const label = field.replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase());
            return <div key={field} className="grid grid-cols-[1fr_2fr] gap-3 py-2">
              <dt className="break-words text-slate-500 dark:text-slate-400">{label}</dt>
              <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{formatValue(result.values[field], type, field)}</dd>
            </div>;
          })}
        </dl>}
    </div>
  </dialog>;
}
