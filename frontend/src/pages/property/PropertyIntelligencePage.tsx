import { ChartColumn, FileDown, Map as MapIcon, MapPin, Search, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  getMunicipalDetails, getMunicipalLayers, getPermitAnalytics, lookupMunicipal,
  type LookupChoice, type MunicipalLayer, type MunicipalRecord, type PermitAnalytics, type PropertyDetails, type RecordGroup,
} from '../../api/propertyIntelligence';
import PageHeader from '../../components/shared/PageHeader';

const CityMap = lazy(() => import('../../components/PropertyIntelligenceMap'));
const sections = [
  { id: 'map', label: 'Interactive Map', icon: MapIcon },
  { id: 'lookup', label: 'Property Lookup', icon: Search },
  { id: 'analytics', label: 'Development Analytics', icon: ChartColumn },
] as const;
type Tab = (typeof sections)[number]['id'];
type Selection = { key: string; id: number };
const currentYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', year: 'numeric' }).format());
const amount = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });
const linkClass = 'font-semibold text-indigo-700 hover:underline dark:text-indigo-300';
const buttonClass = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800';
const inputClass = 'min-h-10 min-w-0 rounded-lg border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900';
const empty = 'text-sm text-slate-500 dark:text-slate-400';

function recordName(item: MunicipalRecord) {
  return item.address || item.label || item.neighbourhood || 'City record';
}

function RecordList({ records }: { records: MunicipalRecord[] }) {
  return records.length ? <ul className="divide-y divide-slate-200 dark:divide-slate-700">{records.map((item, index) => (
    <li key={`${item.id}:${index}`} className="py-2 text-sm">
      <p className="font-semibold">{recordName(item)}</p>
      <p className={empty}>{[item.label !== recordName(item) ? item.label : '', item.category, item.record_date, item.status].filter(Boolean).join(' · ')}</p>
    </li>
  ))}</ul> : <p className={empty}>No matching records in this snapshot.</p>;
}

function PropertyPanel({ selection, close }: { selection: Selection; close: () => void }) {
  const [detail, setDetail] = useState<PropertyDetails>();
  const [error, setError] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const [action, setAction] = useState<'permits' | 'nearby' | null>(null);
  useEffect(() => {
    let current = true;
    if (window.matchMedia('(max-width: 1023px)').matches) panel.current?.scrollIntoView({ block: 'start' });
    getMunicipalDetails(selection.key, selection.id).then(value => { if (current) setDetail(value); })
      .catch(() => { if (current) setError(true); });
    return () => { current = false; };
  }, [selection]);

  const summarise = (group?: RecordGroup, numeric = false) => {
    if (!group?.available) return 'Dataset unavailable';
    return numeric ? `${group.count ?? group.records.length} matching records`
      : group.records.map(item => item.category || item.label).filter(Boolean).join(', ') || 'No matching records';
  };
  const facts = detail ? [
    ['Property address', detail.property.address || 'Address unavailable'],
    ['Neighbourhood', detail.property.neighbourhood || summarise(detail.spatial.boundaries)],
    ['Zoning', summarise(detail.spatial.zoning)],
    ['Building permits', detail.address_matched ? summarise(detail.sections.building, true) : 'Address unavailable'],
    ['Development permits', detail.address_matched ? summarise(detail.sections.development, true) : 'Address unavailable'],
    ['Secondary suite records', detail.address_matched ? summarise(detail.sections.suites, true) : 'Address unavailable'],
    ['Historic resources', detail.address_matched ? summarise(detail.sections.historic, true) : 'Address unavailable'],
    ['Zoning overlays', summarise(detail.spatial.overlays)],
    ['Nearby renewal projects', summarise(detail.spatial.renewal)],
    ...Object.values(detail.details).flat().map(item => [
      item.label, item.label === 'Assessed value' && Number.isFinite(Number(item.value)) ? amount.format(Number(item.value)) : String(item.value),
    ]),
  ] : [];

  const download = () => {
    if (!detail) return;
    const text = [
      'Atlas Property Intelligence — City of Edmonton snapshot', recordName(detail.property), '',
      ...facts.map(([name, value]) => `${name}: ${value}`), '',
      'Permit history',
      ...['building', 'development'].flatMap(key => detail.sections[key]?.records.map(row =>
        [recordName(row), row.label, row.record_date, row.status].filter(Boolean).join(' · ')) ?? []),
      '', `City source: ${detail.source_url}`, `Official zoning: ${detail.official_zoning_url}`,
      'Confirm zoning, permit status, and municipal records with the City of Edmonton.',
    ].join('\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.download = 'atlas-property-report.txt';
    anchor.href = url;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return <aside ref={panel} aria-label="Property details" className="home-panel min-w-0 lg:max-h-[690px] lg:overflow-y-auto">
    <div className="flex items-start justify-between gap-2">
      <div><h2 className="home-section-title">Property details</h2>{detail && <p className={empty}>{recordName(detail.property)}</p>}</div>
      <button type="button" onClick={close} className="rounded-md p-2 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Close property details"><X className="h-4 w-4" /></button>
    </div>
    {error ? <p role="alert" className={empty}>This City record could not be loaded. Select it again.</p>
      : !detail ? <p role="status" className={empty}>Loading City records…</p>
      : <>
        <dl className="my-3 divide-y divide-slate-200 border-y border-slate-200 dark:divide-slate-700 dark:border-slate-700">
          {facts.map(([label, value]) => <div key={label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-2 py-2 text-sm">
            <dt className={empty}>{label}</dt><dd className="break-words text-right font-medium">{value}</dd>
          </div>)}
        </dl>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
          <button type="button" className={buttonClass} onClick={() => setAction(action === 'permits' ? null : 'permits')} aria-expanded={action === 'permits'}>Permit history</button>
          <button type="button" className={buttonClass} onClick={() => setAction(action === 'nearby' ? null : 'nearby')} aria-expanded={action === 'nearby'}>Nearby developments</button>
          <a href={detail.official_zoning_url} target="_blank" rel="noreferrer" className={buttonClass}>Official zoning bylaw</a>
          <button type="button" onClick={download} className={buttonClass}><FileDown aria-hidden="true" className="h-4 w-4" />Export property report</button>
        </div>
        {action === 'permits' && <div className="mt-3 space-y-2">{[['building', 'Building permits'], ['development', 'Development permits']].map(([key, label]) => (
          <section key={key}><h3 className="text-sm font-semibold">{label}</h3>
            {detail.sections[key]?.available && detail.address_matched ? <RecordList records={detail.sections[key].records} /> : <p className={empty}>Permit history unavailable.</p>}
          </section>
        ))}</div>}
        {action === 'nearby' && <div className="mt-3"><h3 className="text-sm font-semibold">Nearby permits</h3><RecordList records={detail.nearby} /></div>}
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Confirm zoning and permit status with the City before advising clients.</p>
        <a className={`${linkClass} mt-1 inline-block text-xs`} href={detail.source_url} target="_blank" rel="noreferrer">City dataset</a>
      </>}
  </aside>;
}

function AddressSearch({ choose }: { choose: (item: LookupChoice) => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<LookupChoice[]>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  return <section aria-label="Search Edmonton property records" className="home-panel min-w-0">
    <form className="flex flex-wrap gap-2" onSubmit={async event => {
      event.preventDefault();
      setBusy(true); setResults(undefined); setMessage('');
      try {
        const response = await lookupMunicipal(query.trim());
        setResults(response.results);
        if (!response.available) setMessage('Address and neighbourhood datasets are awaiting their first sync.');
        else if (!response.results.length) setMessage('No matches. Try a street number and street name, or a neighbourhood.');
      } catch (error) {
        setMessage(error instanceof Error ? error.message : 'Property search is unavailable.');
      } finally { setBusy(false); }
    }}>
      <input aria-label="Address or neighbourhood" placeholder="Search address or neighbourhood" required minLength={3} maxLength={150}
        value={query} onChange={event => setQuery(event.target.value)} className={`${inputClass} flex-1 basis-44`} />
      <button type="submit" disabled={busy} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-indigo-700 px-3 text-sm font-semibold text-white disabled:opacity-60"><Search aria-hidden="true" className="h-4 w-4" />{busy ? 'Searching…' : 'Search'}</button>
    </form>
    {message && <p role="status" className={`${empty} mt-2`}>{message}</p>}
    {!!results?.length && <ul className="mt-2 max-h-56 divide-y divide-slate-200 overflow-auto dark:divide-slate-700">{results.map(item => (
      <li key={`${item.source}:${item.id}`}>
        <button type="button" onClick={() => { choose(item); setResults(undefined); }} className="w-full rounded-md px-2 py-2 text-left text-sm hover:bg-indigo-50 dark:hover:bg-indigo-950">
          <span className="font-semibold">{recordName(item)}</span>
          {item.neighbourhood && item.neighbourhood !== recordName(item) && <span className="ml-2 text-xs text-slate-500">{item.neighbourhood}</span>}
        </button>
      </li>
    ))}</ul>}
  </section>;
}

function Analytics() {
  const [year, setYear] = useState(currentYear);
  const [result, setResult] = useState<PermitAnalytics>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    setResult(undefined); setError(false);
    getPermitAnalytics(year).then(data => { if (active) setResult(data); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [year]);

  return <section aria-labelledby="development-analytics-title" className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 id="development-analytics-title" className="home-section-title">Development Analytics</h2>
      <label className="flex items-center gap-2 text-sm">Permit year
        <select value={year} onChange={event => setYear(Number(event.target.value))} className={inputClass}>
          {Array.from({ length: 8 }, (_, index) => currentYear - index).map(value => <option key={value}>{value}</option>)}
        </select>
      </label>
    </div>
    {error ? <p role="alert" className={empty}>Permit analytics could not be loaded.</p> : !result ? <p role="status" className={empty}>Loading permit totals…</p>
      : <div className="grid gap-3 lg:grid-cols-2">{[['building', 'Building permits'], ['development', 'Development permits']].map(([key, label]) => {
        const data = result.results[key];
        const max = Math.max(1, ...data.months.map(item => item.count));
        return <section key={key} className="home-panel min-w-0">
          <h3 className="home-section-title">{label}</h3>
          {!data.available ? <p className={empty}>This dataset is awaiting its first sync.</p> : <>
            <p className={empty}>{data.months.reduce((total, item) => total + item.count, 0).toLocaleString()} dated records in {year}. {data.undated.toLocaleString()} undated records excluded.</p>
            <h4 className="mb-2 mt-3 text-sm font-semibold">Monthly permit activity</h4>
            {data.months.length ? <ul className="space-y-2">{data.months.map(item => <li key={item.month} className="grid grid-cols-[2.5rem_1fr_auto] items-center gap-2 text-xs">
              <span>{new Intl.DateTimeFormat('en-CA', { month: 'short', timeZone: 'UTC' }).format(new Date(item.month))}</span>
              <span className="rounded-full bg-slate-100 dark:bg-slate-800"><span aria-hidden="true" className="block h-2 rounded-full bg-indigo-600" style={{ width: `${item.count / max * 100}%` }} /></span>
              <span title={item.declared_value == null ? undefined : `Declared value ${amount.format(Number(item.declared_value))}`}>{item.count.toLocaleString()}</span>
            </li>)}</ul> : <p className={empty}>No dated permit records for this year.</p>}
            {data.months.some(item => item.declared_value != null) && <p className="mt-2 text-sm">Declared construction value {amount.format(data.months.reduce((sum, item) => sum + Number(item.declared_value ?? 0), 0))}</p>}
            {!!data.neighbourhoods.length && <>
              <h4 className="mt-4 text-sm font-semibold">Neighbourhoods with the most permits</h4>
              <ul className="divide-y divide-slate-200 dark:divide-slate-700">{data.neighbourhoods.map(item => (
                <li key={item.neighbourhood} className="flex justify-between gap-2 py-1 text-sm"><span>{item.neighbourhood}</span><span>{item.count.toLocaleString()}</span></li>
              ))}</ul>
            </>}
          </>}
          <a href={data.source_url} target="_blank" rel="noreferrer" className={`${linkClass} mt-3 inline-block text-xs`}>City dataset</a>
        </section>;
      })}</div>}
  </section>;
}

export default function PropertyIntelligencePage() {
  const [tab, setTab] = useState<Tab>(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    return requested === 'lookup' || requested === 'analytics' ? requested : 'map';
  });
  const [layers, setLayers] = useState<MunicipalLayer[]>();
  const [monitor, setMonitor] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [focus, setFocus] = useState<{ center: [number, number]; zoom: number } | null>(null);

  useEffect(() => {
    let active = true;
    getMunicipalLayers().then(data => { if (active) { setLayers(data.layers); setMonitor(data.monitor_url); } })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, []);
  const pick = useCallback((key: string, id: number) => setSelection({ key, id }), []);
  const choose = (item: LookupChoice) => {
    pick(item.source, item.id);
    if (item.center) setFocus({ center: item.center, zoom: item.source === 'boundaries' ? 13 : 16 });
  };

  return <div className="mx-auto max-w-[1500px] space-y-3 px-4 py-4 sm:px-6 lg:px-8">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <PageHeader category="Edmonton, AB" title="Property Intelligence" description="City maps, address research, and development trends." icon={MapPin} accent="" />
      {monitor && <a href={monitor} className={buttonClass}>City data monitor</a>}
    </div>
    <nav aria-label="Property Intelligence views" className="flex flex-wrap gap-2">
      {sections.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-pressed={tab === id} className={`${buttonClass} ${tab === id ? 'bg-indigo-700 !text-white hover:!bg-indigo-800' : ''}`}
        onClick={() => { setTab(id); window.history.replaceState(null, '', id === 'map' ? window.location.pathname : `?tab=${id}`); }}>
        <Icon aria-hidden="true" className="h-4 w-4" />{label}
      </button>)}
    </nav>
    {tab === 'analytics' ? <Analytics /> : <>
      <AddressSearch choose={choose} />
      <div className={`grid min-w-0 items-start gap-3 ${selection && tab === 'map' ? 'lg:grid-cols-[minmax(0,1fr)_300px]' : ''}`}>
        {tab === 'map' && (layers ? <Suspense fallback={<p role="status" className={empty}>Loading map…</p>}>
          <CityMap layers={layers} focus={focus} onSelect={pick} />
        </Suspense> : <p role="status" className={empty}>{error ? 'Map layer information is unavailable.' : 'Loading map layers…'}</p>)}
        {selection && <PropertyPanel key={`${selection.key}:${selection.id}`} selection={selection} close={() => setSelection(null)} />}
        {tab === 'lookup' && !selection && <p className={empty}>Search for an address and select a result to see property records and permit history.</p>}
      </div>
    </>}
  </div>;
}
