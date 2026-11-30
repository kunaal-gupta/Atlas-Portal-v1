import { Bookmark, Building2, ChartColumn, Database, FileDown, HardHat, Map as MapIcon, MapPin, RefreshCw, Search, Table2, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  getMunicipalDetails, getMunicipalLayers, getPermitAnalytics, lookupMunicipal,
  type LookupChoice, type MunicipalLayer, type MunicipalRecord, type PermitAnalytics, type PropertyDetails, type RecordGroup,
} from '../../api/propertyIntelligence';
import DataExplorer from './DataExplorer';
import { usePortalUser } from '../../components/auth/AuthContext';
import '@fontsource-variable/instrument-sans/wght.css';
import './property-intelligence.css';

const CityMap = lazy(() => import('../../components/PropertyIntelligenceMap'));
const sections = [
  { id: 'map', label: 'Map explorer', icon: MapIcon },
  { id: 'data', label: 'Data explorer', icon: Table2 },
  { id: 'analytics', label: 'Development analytics', icon: ChartColumn },
] as const;
type Tab = (typeof sections)[number]['id'];
type Selection = { key: string; id: number };
const currentYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', year: 'numeric' }).format());
const amount = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });
const linkClass = 'font-semibold text-indigo-700 hover:underline dark:text-indigo-300';
const buttonClass = 'pi-button';
const inputClass = 'pi-input';
const empty = 'pi-muted';
const formatCount = new Intl.NumberFormat('en-CA');
const compact = new Intl.NumberFormat('en-CA', { notation: 'compact', maximumFractionDigits: 1 });
function savedProperties(storageKey: string): string[] {
  try { return JSON.parse(localStorage.getItem(storageKey) ?? '[]') as string[]; } catch { return []; }
}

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

function PropertyPanel({ selection, close, saved, toggleSaved, explore }: {
  selection: Selection; close: () => void; saved: string[]; toggleSaved: (address: string) => void; explore: (neighbourhood: string) => void;
}) {
  const [detail, setDetail] = useState<PropertyDetails>();
  const [error, setError] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const [action, setAction] = useState<'permits' | 'nearby'>('permits');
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

  const overview = detail ? [
    ['Assessed value', facts.find(([label]) => label === 'Assessed value')?.[1]],
    ['Year built', facts.find(([label]) => label === 'Year built')?.[1]],
    ['Building area', facts.find(([label]) => label === 'Total gross area as reported')?.[1]],
    ['Zoning', detail.spatial.zoning?.records.map(record => record.category || record.label).filter(Boolean).join(', ')],
  ] : [];
  const neighbourhood = detail?.property.neighbourhood || detail?.spatial.boundaries?.records[0]?.label || '';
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
    const preview = window.open('', '_blank');
    if (!preview) return;
    preview.opener = null;
    preview.document.title = 'Atlas property report';
    const body = preview.document.createElement('pre');
    body.style.cssText = 'white-space:pre-wrap;font:15px/1.65 system-ui;margin:3rem auto;max-width:55rem;padding:1rem';
    body.textContent = text;
    preview.document.body.append(body);
    preview.focus();
    preview.print();
  };

  return <aside ref={panel} aria-label="Property overview" className="pi-panel pi-property-drawer min-w-0">
    <div className="flex items-start justify-between gap-2">
      <div><p className="pi-kicker">Property overview</p><h2 className="pi-title">{detail ? recordName(detail.property) : "Property overview"}</h2>{neighbourhood && <p className={empty}>{neighbourhood} · Edmonton, AB</p>}</div>
      <button type="button" onClick={close} className="rounded-md p-2 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Close property overview"><X className="h-4 w-4" /></button>
    </div>
    {error ? <p role="alert" className={empty}>This City record could not be loaded. Select it again.</p>
      : !detail ? <div role="status" aria-label="Loading property overview" className="pi-skeleton mt-4 h-36" />
      : <>
        <dl className="pi-fact-cards">{overview.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || '—'}</dd></div>)}</dl>
        <div className="pi-tools">
          {detail.property.address && <button type="button" className={buttonClass} aria-pressed={saved.includes(detail.property.address)} onClick={() => toggleSaved(detail.property.address)}>
            <Bookmark size={16} />{saved.includes(detail.property.address) ? 'Saved' : 'Save property'}
          </button>}
          {neighbourhood && <button type="button" className={buttonClass} onClick={() => explore(neighbourhood)}>View neighbourhood insights</button>}
        </div>
        <h3 className="pi-details-title">Property details</h3>
        <dl className="my-3 divide-y divide-slate-200 border-y border-slate-200 dark:divide-slate-700 dark:border-slate-700">
          {facts.map(([label, value]) => <div key={label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-2 py-2 text-sm">
            <dt className={empty}>{label}</dt><dd className="break-words text-right font-medium">{value}</dd>
          </div>)}
        </dl>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
          <button type="button" className={buttonClass} onClick={() => setAction('permits')} aria-expanded={action === 'permits'}>Permit history</button>
          <button type="button" className={buttonClass} onClick={() => setAction('nearby')} aria-expanded={action === 'nearby'}>Nearby developments</button>
          <a href={detail.official_zoning_url} target="_blank" rel="noreferrer" className={buttonClass}>Official zoning bylaw</a>
          <button type="button" onClick={download} className={buttonClass}><FileDown aria-hidden="true" className="h-4 w-4" />Print or save PDF</button>
        </div>
        {action === 'permits' && <div className="pi-timeline mt-3 space-y-2">{[['building', 'Building permits'], ['development', 'Development permits']].map(([key, label]) => (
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

function AddressSearch({ choose, query, setQuery }: {
  choose: (item: LookupChoice) => void; query: string; setQuery: (query: string) => void;
}) {
  const [results, setResults] = useState<LookupChoice[]>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  function select(item: LookupChoice) {
    choose(item);
    setQuery(recordName(item));
    setOpen(false);
  }
  useEffect(() => {
    if (!open || query.trim().length < 3) return;
    const request = new AbortController();
    setBusy(true);
    setResults(undefined);
    setMessage('');
    setActiveIndex(-1);
    const timer = window.setTimeout(() => {
      lookupMunicipal(query.trim(), request.signal).then(response => {
        if (request.signal.aborted) return;
        setResults(response.results);
        if (!response.available) setMessage('Property search is unavailable.');
        else if (!response.results.length) setMessage('No matching addresses or neighbourhoods.');
      }).catch(() => { if (!request.signal.aborted) setMessage('Property search could not be loaded.'); })
        .finally(() => { if (!request.signal.aborted) setBusy(false); });
    }, 180);
    return () => { request.abort(); window.clearTimeout(timer); };
  }, [open, query]);

  return <section aria-label="Search Edmonton property records" className="pi-search-wrap" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <form className="pi-search" onSubmit={event => {
      event.preventDefault();
      if (open && results?.length) select(results[Math.max(0, activeIndex)]);
      else setOpen(true);
    }}>
      <Search size={20} aria-hidden="true" />
      <input ref={input} aria-label="Address or neighbourhood" placeholder="Search an Edmonton address or neighbourhood" maxLength={150}
        role="combobox" aria-autocomplete="list" aria-controls={open && query.trim().length >= 3 ? 'pi-property-suggestions' : undefined} aria-expanded={open && !!results?.length}
        aria-activedescendant={open && activeIndex >= 0 ? `pi-suggestion-${activeIndex}` : undefined}
        value={query} onFocus={() => setOpen(true)} onChange={event => { setResults(undefined); setActiveIndex(-1); setQuery(event.target.value); setOpen(true); }}
        onKeyDown={event => {
          if (event.key === 'Escape') { setOpen(false); return; }
          if (!open || !results?.length || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
          event.preventDefault();
          setActiveIndex(index => (index + (event.key === 'ArrowDown' ? 1 : index < 0 ? 0 : -1) + results.length) % results.length);
        }} />
      {query && <button type="button" className="pi-button pi-icon-action" aria-label="Clear search" onClick={() => {
        setQuery(''); setResults(undefined); setActiveIndex(-1); input.current?.focus();
      }}><X size={16} /></button>}
      <button type="submit" className="pi-button pi-primary pi-submit" aria-label="Search properties" disabled={query.trim().length < 3}><Search size={16} aria-hidden="true" /><span>Search</span></button>
    </form>
    {open && query.trim().length >= 3 && <div className="pi-suggestions">
      {busy && <div className="pi-skeleton h-12" role="status" aria-label="Searching" />}
      {message && <p role="status" className="pi-empty">{message}</p>}
      <ul id="pi-property-suggestions" role="listbox" aria-label="Address suggestions">{results?.map((item, index) => (
        <li id={`pi-suggestion-${index}`} key={`${item.source}:${item.id}`} role="option" aria-selected={activeIndex === index}>
          <button type="button" onClick={() => select(item)}><MapPin size={16} /><span><strong>{recordName(item)}</strong>
            {item.neighbourhood && item.neighbourhood !== recordName(item) && <small>{item.neighbourhood}</small>}</span></button>
        </li>
      ))}</ul>
    </div>}
  </section>;
}

function Analytics({ neighbourhood, clear }: { neighbourhood: string; clear: () => void }) {
  const [year, setYear] = useState(currentYear);
  const [selectedMonth, setSelectedMonth] = useState<number | null>(null);
  const [pointedMonth, setPointedMonth] = useState<number | null>(null);
  const [result, setResult] = useState<PermitAnalytics>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    setResult(undefined); setError(false);
    getPermitAnalytics(year, neighbourhood).then(data => { if (active) setResult(data); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [year, neighbourhood]);

  const building = result?.results.building;
  const development = result?.results.development;
  const available = [building, development].some(item => item?.available);
  const total = (building?.total ?? 0) + (development?.total ?? 0);
  const previous = (building?.previous_total ?? 0) + (development?.previous_total ?? 0);
  const change = previous ? ((total - previous) / previous * 100).toFixed(1) : null;
  const months = Array.from({ length: year === currentYear ? Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', month: 'numeric' }).format()) : 12 }, (_, month) => {
    const key = `-${String(month + 1).padStart(2, '0')}-`;
    return {
      label: new Intl.DateTimeFormat('en-CA', { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month, 1))),
      building: building?.months.find(item => item.month.includes(key))?.count ?? 0,
      development: development?.months.find(item => item.month.includes(key))?.count ?? 0,
    };
  });
  const highlighted = pointedMonth ?? selectedMonth;
  const monthDetail = highlighted == null ? undefined : months[highlighted];
  const peak = Math.max(1, ...months.flatMap(month => [month.building, month.development]));
  const top = result?.neighbourhoods ?? [];
  return <section aria-labelledby="development-analytics-title" className="space-y-3">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 id="development-analytics-title" className="pi-title">{neighbourhood || 'Development activity'}</h2>
        <p className="pi-muted">{year === currentYear ? 'Year to date' : 'Calendar year'} · {neighbourhood || 'Edmonton'}</p></div>
      <div className="pi-tools">
        {neighbourhood && <button className={buttonClass} type="button" onClick={clear}>All neighbourhoods</button>}
        <label className="flex items-center gap-2 text-sm">Permit year<select value={year} onChange={event => { setYear(Number(event.target.value)); setSelectedMonth(null); setPointedMonth(null); }} className={inputClass}>
          {Array.from({ length: 8 }, (_, index) => currentYear - index).map(value => <option key={value}>{value}</option>)}
        </select></label>
      </div>
    </header>
    {error ? <p role="alert" className="pi-empty">Permit analytics could not be loaded.</p> : !result ? <div className="pi-skeleton h-64" role="status" aria-label="Loading permit analytics" />
      : !available ? <p className="pi-empty">Permit analytics are not yet available.</p> : <>
        <div className="pi-metrics pi-metrics-three">
          <Metric label="Permit records" value={formatCount.format(total)} icon={HardHat} note={change ? `${Number(change) > 0 ? '+' : ''}${change}% vs prior year` : undefined} />
          <Metric label="Declared construction value" value={building?.construction_value == null ? '—' : amount.format(Number(building.construction_value))} icon={Building2} />
          <Metric label="Dwelling units added" value={building?.units_added == null ? '—' : formatCount.format(building.units_added)} icon={ChartColumn} />
        </div>
        {(neighbourhood || !building?.available || !development?.available) && <p className="pi-muted">{!building?.available || !development?.available ? 'Totals reflect available permit datasets.' : `${building.total.toLocaleString()} building permits and ${development.total.toLocaleString()} development permits recorded in ${neighbourhood}.`}</p>}
        <div className="pi-analytics-grid">
          <section className="pi-panel min-w-0">
            <h3 className="pi-title">Monthly permit activity</h3>
            <div className="pi-chart-legend"><span>Building permits</span><span>Development permits</span></div>
            <div className="pi-chart" role="group" aria-label="Monthly building and development permit counts">
              {months.map((month, index) => <button type="button" key={month.label} className="pi-chart-month" aria-pressed={selectedMonth === index}
                aria-label={`${month.label}: ${month.building} building permits, ${month.development} development permits`}
                data-highlighted={highlighted === index}
                onClick={() => setSelectedMonth(value => value === index ? null : index)}
                onPointerEnter={event => { if (event.pointerType === 'mouse') setPointedMonth(index); }}
                onPointerLeave={() => setPointedMonth(null)} onFocus={() => setPointedMonth(index)} onBlur={() => setPointedMonth(null)}>
                <div className="pi-bar-pair" aria-label={`${month.label}: ${month.building} building and ${month.development} development`}>
                  <span style={{ height: `${month.building / peak * 100}%` }} /><span style={{ height: `${month.development / peak * 100}%` }} />
                </div><small>{month.label}</small>
              </button>)}
            </div>
            <p className="pi-chart-detail pi-muted" aria-live="polite">{monthDetail &&
              `${monthDetail.label} · ${formatCount.format(monthDetail.building)} building · ${formatCount.format(monthDetail.development)} development`}
            </p>
          </section>
          <section className="pi-panel min-w-0">
            <h3 className="pi-title">{neighbourhood ? 'Neighbourhood permit totals' : 'Most active neighbourhoods'}</h3>
            {top.length ? <ol className="pi-ranking">{top.map(({ neighbourhood: name, count }) => <li key={name}>
              <div><span>{name}</span><strong>{formatCount.format(count)}</strong></div><span className="pi-ranking-track"><i style={{ width: `${count / top[0].count * 100}%` }} /></span>
            </li>)}</ol> : <p className="pi-empty">No matching neighbourhood activity.</p>}
          </section>
        </div>
      </>}
  </section>;
}

function Metric({ label, value, icon: Icon, note }: { label: string; value: string; icon: typeof HardHat; note?: string }) {
  return <div className="pi-metric"><div><Icon size={17} aria-hidden="true" /><span>{label}</span></div><strong>{value}</strong>{note && <small>{note}</small>}</div>;
}

export default function PropertyIntelligencePage() {
  const readTab = (): Tab => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    return requested === 'analytics' || requested === 'data' ? requested : 'map';
  };
  const [tab, setTab] = useState<Tab>(readTab);
  const [layers, setLayers] = useState<MunicipalLayer[]>();
  const [error, setError] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [focus, setFocus] = useState<{ center: [number, number]; zoom: number } | null>(null);
  const [activeDataset, setActiveDataset] = useState('building');
  const [mapDataset, setMapDataset] = useState<string>();
  const [split, setSplit] = useState(false);
  const [query, setQuery] = useState('');
  const [neighbourhood, setNeighbourhood] = useState('');
  const email = usePortalUser()?.email ?? "";
  const storageKey = `atlas:saved-properties:${email}`;
  const [saved, setSaved] = useState(() => savedProperties(storageKey));
  const [savedError, setSavedError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const closeMenus = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      const target = event.target;
      document.querySelectorAll<HTMLDetailsElement>('.pi-menu[open]').forEach(menu => {
        if (!menu.contains(target)) menu.open = false;
      });
    };
    window.addEventListener('pointerdown', closeMenus);
    return () => window.removeEventListener('pointerdown', closeMenus);
  }, []);

  useEffect(() => {
    let active = true;
    setError(false);
    getMunicipalLayers().then(data => { if (active) setLayers(data.layers); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [retry]);
  useEffect(() => {
    const pop = () => setTab(readTab());
    window.addEventListener('popstate', pop);
    return () => window.removeEventListener('popstate', pop);
  }, []);
  const navigate = (next: Tab) => {
    if (tab !== next) window.history.pushState(null, '', next === 'map' ? window.location.pathname : `?tab=${next}`);
    setTab(next);
  };
  const pick = useCallback((key: string, id: number) => setSelection({ key, id }), []);
  const choose = (item: LookupChoice) => {
    if (item.source !== 'requests') pick(item.source, item.id);
    else setSelection(null);
    if (item.center) setFocus({ center: item.center, zoom: item.source === 'boundaries' ? 13 : 16 });
  };
  const fromTable = (item: LookupChoice) => {
    choose(item);
    if (split) return;
    setMapDataset(item.source);
    navigate('map');
  };
  const toggleSaved = (address: string) => {
    const items = saved.includes(address) ? saved.filter(item => item !== address) : [...saved, address];
    setSaved(items);
    try { localStorage.setItem(storageKey, JSON.stringify(items)); } catch { /* Session state remains available. */ }
  };
  const latest = layers?.flatMap(layer => layer.imported_at ? [layer.imported_at] : []).sort().at(-1);
  const panel = selection && <PropertyPanel key={`${selection.key}:${selection.id}`} selection={selection} close={() => setSelection(null)} saved={saved} toggleSaved={toggleSaved}
    explore={name => { setNeighbourhood(name); navigate('analytics'); }} />;
  const map = (dataset?: string, compactMap = false) => layers ? <Suspense fallback={<div className="pi-skeleton h-96" role="status" aria-label="Loading map" />}>
    <CityMap layers={layers} focus={focus} onSelect={pick} activeDataset={dataset} compactMap={compactMap} onReset={() => { setFocus(null); setSelection(null); }} />
  </Suspense> : <div className="pi-skeleton h-96" role="status" aria-label="Loading map layers" />;

  return <div className="pi-page">
    <header className="pi-hero">
      <div className="pi-hero-heading"><div className="pi-brand-icon"><MapPin size={24} /></div><div>
        <h1>Property intelligence</h1><p>Edmonton, Alberta</p></div>
      </div>
      <div className="pi-freshness">
        {latest && <><i />Updated {new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeZone: 'America/Edmonton' }).format(new Date(latest))}</>}
        <button type="button" aria-label="Refresh published dataset counts" onClick={() => setRetry(value => value + 1)}><RefreshCw size={15} /></button>
      </div>
      <div className="pi-metrics pi-summary">
        {[{ key: 'building', label: 'Building permits', icon: HardHat }, { key: 'development', label: 'Development permits', icon: Building2 },
          { key: 'zoning', label: 'Zoning areas', icon: MapIcon }, { key: 'sources', label: 'Data sources', icon: Database }].map(({ key, label, icon }) => {
          const rows = key === 'sources' ? layers?.length : layers?.find(layer => layer.key === key)?.rows;
          return <Metric key={key} icon={icon} label={label} value={rows == null ? '—' : compact.format(rows)} />;
        })}
      </div>
    </header>
    <nav aria-label="Property Intelligence views" className="pi-tabs">
      {sections.map(({ id, label, icon: Icon }) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => { if (id === 'map') setMapDataset(undefined); navigate(id); }}>
        <Icon aria-hidden="true" size={17} />{label}
      </button>)}
    </nav>
    {error ? <p role="alert" className="pi-empty">Property data could not be loaded. <button type="button" className="pi-text-button" onClick={() => setRetry(value => value + 1)}>Try again</button></p>
      : tab === 'analytics' ? <Analytics neighbourhood={neighbourhood} clear={() => setNeighbourhood('')} />
      : tab === 'data' ? layers ? <div className={`pi-split ${split ? 'pi-split-active' : ''}`}>
        <DataExplorer layers={layers} selected={activeDataset} select={setActiveDataset} onMap={fromTable} selectedRecord={selection?.key === activeDataset ? selection.id : undefined} split={split} toggleSplit={() => setSplit(value => !value)} />
        {split && <div className="space-y-3 min-w-0">{map(activeDataset, true)}{panel}</div>}
      </div> : <div className="pi-skeleton h-72" role="status" aria-label="Loading datasets" />
      : <>
        <div className="pi-address-tools">
          <AddressSearch choose={choose} query={query} setQuery={setQuery} />
          <details className="pi-menu pi-bookmarks">
            <summary className="pi-button"><Bookmark size={17} />Saved{saved.length > 0 && <span className="pi-count">{saved.length}</span>}</summary>
            <div className="pi-menu-body space-y-2">
              <h2 className="pi-title">Saved properties</h2>
              {saved.length ? <div className="pi-tools mt-2">{saved.map(address => <button className={buttonClass} type="button" key={address}
                onClick={event => { const menu = event.currentTarget.closest('details'); setSavedError(''); setQuery(address); lookupMunicipal(address).then(response => {
                  const record = response.results.find(item => item.address === address);
                  if (record) { choose(record); if (menu) menu.open = false; } else setSavedError('This address is unavailable in the current records.');
                }).catch(() => setSavedError('This address could not be loaded.')); }}><Bookmark size={15} />{address}</button>)}</div> : <p className="pi-muted">Save a property from its overview to find it in this browser.</p>}
              {savedError && <p className="pi-muted" role="status">{savedError}</p>}
            </div>
          </details>
        </div>
        <div className={`pi-research ${panel && tab === 'map' ? 'pi-research-selected' : ''}`}>
          {tab === 'map' && map(mapDataset)}
          {panel}
        </div>
      </>}
  </div>;
}
