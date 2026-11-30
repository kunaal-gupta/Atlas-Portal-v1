import { Building2, Construction, FileText, Landmark, LoaderCircle, MapPin, Map as MapIcon, Layers, X } from 'lucide-react';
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

const locationFields = new Set(['latitude', 'longitude', 'location', 'geometry_point', 'point_location']);
const descriptionFields = ['job_description', 'description_of_development', 'description', 'overlay_descr'];
const summaryFields = ['issue_date', 'permit_date', 'permit_type', 'work_type', 'construction_value', 'permit_class', 'zoning'];
const fieldLabels: Record<string, string> = {
  record_id: 'Record ID', row_id: 'Row ID', neighbourhood_id: 'Neighbourhood ID', neighbourhood_numberr: 'Neighbourhood number',
  overlay_descr: 'Overlay description', bylaw_no: 'Bylaw number', agreement_no: 'Agreement number',
  zoning_id: 'Zoning ID', zoning_descr: 'Zoning description',
  warning_type_1: 'Primary heritage designation', warning_type_2: 'Secondary heritage designation',
  warning_type_3: 'Additional heritage designation', bia: 'BIA', description_of_development: 'Description of development',
};

function permitFieldLabel(id: string) {
  return fieldLabels[id] ?? id.replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase());
}

function RecordFacts({ facts }: { facts: { id: string; value: string }[] }) {
  return <ul className="divide-y divide-slate-100 dark:divide-slate-800">
    {facts.map(({ id, value }) => <li key={id} className="flex min-w-0 items-start gap-2.5 py-1.5 text-sm leading-5">
      <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-slate-400 dark:bg-slate-500" />
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-3 sm:grid-cols-[minmax(0,9rem)_minmax(0,1fr)]">
        <span className="break-words text-slate-600 dark:text-slate-400">{permitFieldLabel(id)}</span>
        <span className="whitespace-pre-wrap font-medium [overflow-wrap:anywhere]">{value}</span>
      </div>
    </li>)}
  </ul>;
}

export type NeighbourhoodRecordKind = NeighbourhoodPermit | 'historic' | 'renewal' | 'zoning' | 'overlays';

const recordPresentation = {
  zoning: { title: 'Zoning bylaw', icon: MapIcon, accent: 'bg-violet-50 text-violet-800 dark:bg-violet-950/50 dark:text-violet-200' },
  overlays: { title: 'Zoning overlay', icon: Layers, accent: 'bg-pink-50 text-pink-800 dark:bg-pink-950/50 dark:text-pink-200' },
  building: { title: 'Building permit', icon: Building2, accent: 'bg-blue-50 text-blue-800 dark:bg-blue-950/50 dark:text-blue-200' },
  development: { title: 'Development permit', icon: FileText, accent: 'bg-orange-50 text-orange-800 dark:bg-orange-950/50 dark:text-orange-200' },
  historic: { title: 'Historic resource', icon: Landmark, accent: 'bg-purple-50 text-purple-800 dark:bg-purple-950/50 dark:text-purple-200' },
  renewal: { title: 'Neighbourhood & alley renewal', icon: Construction, accent: 'bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200' },
};

export function NeighbourhoodRecordDialog({ kind, id, close }: { kind: NeighbourhoodRecordKind; id: number; close: () => void }) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [data, setData] = useState<ExplorerData | null>();
  useEffect(() => {
    const modal = dialog.current;
    if (modal && !modal.open) modal.showModal();
    const request = new AbortController();
    getMunicipalExplorer(kind, { record: String(id) }, request.signal)
      .then(result => { if (!request.signal.aborted) setData(result); })
      .catch(() => { if (!request.signal.aborted) setData(null); });
    return () => request.abort();
  }, [kind, id]);

  const result = data?.results[0];
  const { title, icon: Icon, accent } = recordPresentation[kind];
  const nameField = { historic: 'name_of_historic_resource', renewal: 'type', zoning: 'zoning', overlays: 'overlay_code',
    building: '', development: '' }[kind];
  const sourceName = result?.values[nameField];
  const name = typeof sourceName === 'string' ? sourceName.trim() : '';
  const address = result?.record.address?.trim();
  const neighbourhood = result?.record.neighbourhood?.trim();
  const status = result?.record.status?.trim();
  const headerFields = new Map([
    ['address', address], ['building_address', address], ['neighbourhood', neighbourhood],
    ['status', status], [nameField, name],
  ]);
  const facts = result ? (data?.columns ?? []).flatMap(({ id: field, kind: type }) => {
    const value = result.values[field];
    if (type === 'geometry' || locationFields.has(field) || (typeof value === 'string' && headerFields.get(field) === value.trim())
      || value == null || (typeof value === 'string' && ['', '—', '-'].includes(value.trim()))) return [];
    return [{ id: field, value: formatValue(value, type, field) }];
  }) : [];
  const descriptions = facts.filter(fact => descriptionFields.includes(fact.id));
  const summary = summaryFields.flatMap(field => facts.filter(fact => fact.id === field));
  const details = facts.filter(fact => !descriptionFields.includes(fact.id) && !summaryFields.includes(fact.id));

  return <dialog ref={dialog} aria-labelledby={heading} onClose={close}
    className="m-auto max-h-[84dvh] w-[calc(100%_-_1.5rem)] max-w-[34rem] overflow-hidden rounded-xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/55 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
    <div className="flex max-h-[84dvh] flex-col">
      <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 px-4 py-3 dark:border-slate-700">
        <div className="min-w-0">
          <h3 id={heading} className={`inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold ${accent}`}>
            <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />{title}
          </h3>
          {(name || address) && <p className="mt-1.5 break-words text-base font-semibold leading-snug tracking-tight">{name || address}</p>}
          {(name && address || neighbourhood || status) && <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
            {name && address && <span className="break-words">{address}</span>}
            {neighbourhood && <span className="inline-flex min-w-0 items-center gap-1">
              <MapPin aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /><span className="break-words">{neighbourhood}</span>
            </span>}
            {status && <span className="rounded-md bg-slate-100 px-2 py-0.5 font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">{status}</span>}
          </div>}
        </div>
        <button type="button" aria-label="Close record details" onClick={() => dialog.current?.close()}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-600 dark:text-slate-300 dark:hover:bg-slate-800">
          <X aria-hidden="true" className="h-4 w-4" />
        </button>
      </header>
      <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain px-4 py-3">
        {data === undefined ? <Loading>Loading record details…</Loading> : !result
          ? <p role="status" className="text-sm text-slate-500">Record details are unavailable.</p>
          : <>
            {descriptions.map(({ id: field, value }) => <section key={field} className="rounded-lg bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
              <h4 className="mb-0.5 text-xs font-semibold">{permitFieldLabel(field)}</h4>
              <p className="whitespace-pre-wrap text-sm leading-5 text-slate-700 [overflow-wrap:anywhere] dark:text-slate-300">{value}</p>
            </section>)}
            {summary.length > 0 && <RecordFacts facts={summary} />}
            <section className="border-t border-slate-200 pt-2.5 dark:border-slate-700">
              <h4 className="mb-0.5 text-xs font-semibold">Record details</h4>
              <RecordFacts facts={[{ id: 'record_id', value: String(result.record.id) }, ...details]} />
            </section>
          </>}
      </div>
    </div>
  </dialog>;
}
