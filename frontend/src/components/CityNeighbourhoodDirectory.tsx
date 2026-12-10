import { Columns2, List, LoaderCircle, Map, MapPin, Search, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { getNeighbourhoods, neighbourhoodKey, neighbourhoodName, type CityNeighbourhood } from '../api/cityData';

import { getNeighbourhoodResearch, type NeighbourhoodResearch } from '../api/propertyIntelligence';
import { boundaryDefaults, neighbourhoodLayers, type NeighbourhoodActivitySelection, type NeighbourhoodLayer } from './neighbourhoodMapOptions';

import { NeighbourhoodRecordDialog, NeighbourhoodPermitList, type NeighbourhoodRecordKind } from './NeighbourhoodRecords';
import AssessmentHistory from './AssessmentHistory';
import MapDataPreview from './shared/MapDataPreview';

const BoundaryMap = lazy(() => import('./NeighbourhoodBoundaryMap'));
const pageSize = 12;
const comparisonLimit = 4;
const assessmentCurrency = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', year: 'numeric', month: '2-digit', day: '2-digit' });
const controls = 'rounded-md px-3 py-2 text-sm font-semibold hover:bg-slate-100 dark:hover:bg-slate-800';
const currentYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Edmonton', year: 'numeric' }).format());
const source = 'https://data.edmonton.ca/d/65fr-66s6';

type OpenRecord = (kind: NeighbourhoodRecordKind, id: number) => void;

const neighbourhoodFields = {
  'Neighbourhood number': (record: CityNeighbourhood) => record.number,
  'Civic ward': (record: CityNeighbourhood) => record.ward,
  'Planning district': (record: CityNeighbourhood) => record.district,
  'Effective start': (record: CityNeighbourhood) => record.start_date.slice(0, 10),
  'Effective end': (record: CityNeighbourhood) => record.end_date.slice(0, 10),
  'Description': (record: CityNeighbourhood) => record.description,
};

function LocalActivity({ name, openRecord }: { name: string; openRecord: OpenRecord }) {
  const [result, setResult] = useState<NeighbourhoodResearch>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    getNeighbourhoodResearch(name, request.signal).then(data => { if (!request.signal.aborted) setResult(data); })
      .catch(() => { if (!request.signal.aborted) setFailed(true); });
    return () => request.abort();
  }, [name]);

  return <NeighbourhoodActivityDetails name={name} result={failed ? null : result} openRecord={openRecord} />;
}

function NeighbourhoodActivityDetails({ name, result, openRecord }: {
  name: string; result: NeighbourhoodResearch | null | undefined; openRecord: OpenRecord;
}) {
  if (result === null) return <p className="mt-3 text-sm text-slate-500" role="status">Neighbourhood activity could not be loaded.</p>;
  if (!result) return <p className="mt-3 flex items-center gap-2 text-sm text-slate-500" role="status">
    <LoaderCircle aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />Loading neighbourhood activity…
  </p>;
  const groups = (['historic', 'renewal', 'building', 'development'] as const).map(key => {
    const section = result.sections[key];
    if (key === 'building' || key === 'development') {
      return <NeighbourhoodPermitList key={key} name={name} kind={key} section={section} openPermit={openRecord} />;
    }
    return <section key={key} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
      <h4 className="flex items-baseline justify-between gap-2 text-sm font-semibold">
        <span>{neighbourhoodLayers[key].label}</span>{section.available && <span>{section.count.toLocaleString('en-CA')}</span>}
      </h4>
      {!section.available ? <p className="mt-2 text-xs text-slate-500">City records are unavailable.</p>
        : !section.count ? <p className="mt-2 text-xs text-slate-500">No matching records.</p>
        : <ul className="mt-2 space-y-2 text-xs">{section.records.map(record => <li key={record.id}>
          <button type="button" onClick={() => openRecord(key, record.id)}
            className="block w-full rounded px-2 py-1.5 text-left hover:bg-slate-100 focus-visible:bg-slate-100 dark:hover:bg-slate-800 dark:focus-visible:bg-slate-800">
            <span className="block font-semibold">{record.label || record.address || record.category || 'City record'}</span>
            <span className="block text-slate-500 dark:text-slate-400">{[record.address !== record.label && record.label ? record.address : '', record.category !== record.label ? record.category : '', record.period || record.record_date, record.status].filter(Boolean).join(' · ')}</span>
          </button>
        </li>)}</ul>}
      {section.count > section.records.length && <p className="mt-2 text-xs text-slate-500">Showing {section.records.length} records</p>}
    </section>;
  });
  const zoningGroups = (['zoning', 'overlays'] as const).map(key => {
    const section = result.sections[key];
    if (!section) return null;
    const title = key === 'zoning' ? 'Zoning bylaws' : 'Zoning overlays';
    return <section key={key} className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
      <h4 className="flex justify-between gap-2 text-sm font-semibold">
        <span>{title}</span>{section.available && <span>{section.count.toLocaleString('en-CA')}</span>}
      </h4>
      {!section.available ? <p className="mt-2 text-xs text-slate-500">City records are unavailable.</p>
        : !section.count ? <p className="mt-2 text-xs text-slate-500">No matching records.</p>
        : <ul className={`mt-2 max-h-56 divide-y divide-slate-100 overflow-y-auto overscroll-contain text-xs dark:divide-slate-700 ${key === 'overlays' ? 'list-inside list-disc' : ''}`}>
          {section.records.map(record => <li className="py-1.5" key={record.id}>
            <button type="button" onClick={() => openRecord(key, record.id)}
              title={key === 'overlays' ? record.overlay_name || record.label : undefined}
              aria-label={key === 'overlays' && record.overlay_code ? `${record.overlay_code} · ${record.overlay_name || record.label}` : undefined}
              className="break-words text-left font-semibold text-indigo-700 underline underline-offset-2 hover:text-indigo-900 dark:text-indigo-300 dark:hover:text-indigo-100">
              {key === 'overlays' ? record.overlay_code || record.label : record.label}
            </button>
          </li>)}
        </ul>}
    </section>;
  });
  const requests = result.requests;
  const assessment = result.assessments;
  return <div className="mt-3 space-y-3">
    <section className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800">
      <h4 className="text-sm font-semibold">Residential assessments</h4>
      {assessment?.available ? <dl className="mt-2 grid grid-cols-2 gap-2">
        <div><dt className="text-xs">Average assessed value</dt><dd className="font-semibold tabular-nums">
          {assessment.average == null ? '—' : assessmentCurrency.format(assessment.average)}
        </dd></div>
        <div><dt className="text-xs">Assessment records</dt><dd className="font-semibold tabular-nums">{assessment.count.toLocaleString('en-CA')}</dd></div>
      </dl> : <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">Residential assessment data is unavailable.</p>}
    </section>
    <AssessmentHistory scope="neighbourhood" value={name} />
    {groups}
    {zoningGroups}
    <section className="rounded-lg border border-slate-200 p-3 dark:border-slate-700">
      <h4 className="flex justify-between gap-2 text-sm font-semibold">
        <span>311 requests</span>{requests.available && <span>{requests.count.toLocaleString('en-CA')}</span>}
      </h4>
      {requests.available ? <>
        <p className="mt-1 text-xs text-slate-500">Past {requests.days} days{requests.staged ? ' · Partial import' : ''}</p>
        {requests.categories.length ? <ul className="mt-2 space-y-1 text-xs">{requests.categories.map(item =>
          <li key={item.category} className="flex justify-between gap-2"><span>{item.category}</span><span>{item.count.toLocaleString('en-CA')}</span></li>
        )}</ul> : <p className="mt-2 text-xs text-slate-500">{requests.count ? 'No category breakdown available.' : requests.staged ? 'No matching requests in the saved records yet.' : 'No matching requests.'}</p>}
      </> : <p className="mt-2 text-xs text-slate-500">No 311 records have been imported yet.</p>}
    </section>
  </div>;
}

function NeighbourhoodComparison({ id, records, selected, remove, choose, openRecord }: {
  id: string; openRecord: OpenRecord;
  records: CityNeighbourhood[]; selected: string; remove: (key: string) => void; choose: (key: string) => void;
}) {
  const [showDetails, setShowDetails] = useState(false);
  const detailsId = useId();
  const [results, setResults] = useState<Record<string, NeighbourhoodResearch | null>>({});
  const loaded = useRef(new Set<string>());
  useEffect(() => {
    const request = new AbortController();
    records.forEach(record => {
      const key = neighbourhoodKey(record);
      if (loaded.current.has(key)) return;
      getNeighbourhoodResearch(record.name || neighbourhoodName(record), request.signal).then(
        data => {
          if (request.signal.aborted) return;
          loaded.current.add(key);
          setResults(current => ({ ...current, [key]: data }));
        },
        () => { if (!request.signal.aborted) setResults(current => ({ ...current, [key]: null })); },
      );
    });
    return () => request.abort();
  }, [records]);

  return <section id={id} aria-label="Compare neighbourhoods" className="mt-4 space-y-3 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
    <h4 className="text-sm font-semibold">Compare neighbourhoods</h4>
    {!records.length && <p className="text-sm text-slate-500 dark:text-slate-400">Select up to {comparisonLimit} neighbourhoods to compare.</p>}
    {!!records.length && <>
      <div className="flex flex-wrap gap-1.5">
        {records.map(record => {
          const key = neighbourhoodKey(record);
          const name = neighbourhoodName(record);
          return <div key={key} className="inline-flex items-center rounded-full border border-slate-200 dark:border-slate-700">
            <button type="button" aria-pressed={selected === key} onClick={() => choose(key)}
              className="rounded-l-full px-2 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-950">{name}</button>
            <button type="button" aria-label={`Remove ${name} from comparison`} onClick={() => remove(key)}
              className="rounded-r-full px-1.5 py-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"><X size={13} aria-hidden="true" /></button>
          </div>;
        })}
      </div>
      {records.length === 1 ? <p className="text-xs text-slate-500 dark:text-slate-400">Select another neighbourhood to compare.</p>
        : <div tabIndex={0} role="region" aria-label="Neighbourhood comparison table" className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-800"><tr>
              <th scope="col" className="p-2">Detail</th>
              {records.map(record => <th scope="col" key={neighbourhoodKey(record)} className="min-w-24 p-2 text-right">{neighbourhoodName(record)}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {Object.entries(neighbourhoodFields).map(([label, value]) => <tr key={label}>
                <th scope="row" className="p-2 font-medium">{label}</th>
                {records.map(record => <td key={neighbourhoodKey(record)} className="min-w-32 break-words p-2 align-top">{value(record) || '—'}</td>)}
              </tr>)}
              {(['Average residential assessment', 'Assessment records'] as const).map(label => <tr key={label}>
                <th scope="row" className="p-2 font-medium">{label}</th>
                {records.map(record => {
                  const key = neighbourhoodKey(record);
                  const data = results[key];
                  const assessment = data?.assessments;
                  const value = label === 'Assessment records' ? assessment?.count.toLocaleString('en-CA')
                    : assessment?.average == null ? null : assessmentCurrency.format(assessment.average);
                  return <td key={key} className="p-2 text-right tabular-nums">{assessment?.available && value != null ? value
                    : data === undefined ? <span aria-label="Loading">…</span> : <span aria-label="Unavailable">—</span>}</td>;
                })}
              </tr>)}
              {(['building', 'development', 'historic', 'renewal', 'zoning', 'overlays', 'requests'] as const).map(layer => <tr key={layer}>
                <th scope="row" className="p-2 font-medium">{layer === 'requests' ? '311 requests' : layer === 'zoning' ? 'Zoning bylaws' : layer === 'overlays' ? 'Zoning overlays' : neighbourhoodLayers[layer].label}</th>
                {records.map(record => {
                  const key = neighbourhoodKey(record);
                  const data = results[key];
                  const count = layer === 'requests' ? data?.requests : data?.sections[layer];
                  return <td key={key} className="p-2 text-right tabular-nums">{count?.available ? <>{count.count.toLocaleString('en-CA')}{layer === 'requests' && data?.requests.staged && <span className="block text-xs text-slate-500">Partial</span>}</>
                    : data === undefined ? <span aria-label="Loading">…</span> : <span aria-label="Unavailable">—</span>}</td>;
                })}
              </tr>)}
            </tbody>
          </table>
        </div>}
      {records.length > 1 && <>
        <button type="button" className={controls} aria-expanded={showDetails} aria-controls={detailsId}
          onClick={() => setShowDetails(value => !value)}>{showDetails ? 'Hide full details' : 'Show full details'}</button>
        <div id={detailsId} hidden={!showDetails}>
          {showDetails && <div className="grid gap-4 md:grid-cols-2">
            {records.map(record => {
              const key = neighbourhoodKey(record);
              return <section key={key} className="min-w-0 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
                <h5 className="font-semibold">{neighbourhoodName(record)}</h5>
                <NeighbourhoodActivityDetails name={record.name || neighbourhoodName(record)} result={results[key]} openRecord={openRecord} />
              </section>;
            })}
          </div>}
        </div>
      </>}
    </>}
  </section>;
}

function NeighbourhoodSearch({ query, records, change, choose }: {
  query: string; records: CityNeighbourhood[]; change: (value: string) => void; choose: (record: CityNeighbourhood) => void;
}) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const suggestions = query.trim() ? records.slice(0, 8) : [];
  const expanded = open && query.trim().length > 0;
  const active = highlight >= 0 && highlight < suggestions.length ? highlight : -1;

  function pick(record: CityNeighbourhood) {
    choose(record);
    setOpen(false);
    setHighlight(-1);
  }

  return <section className="neighbourhood-lookup" aria-label="Neighbourhood lookup"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
    <form className="flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 px-3 focus-within:border-indigo-500 dark:border-slate-700"
      onSubmit={event => {
        event.preventDefault();
        if (suggestions.length) pick(suggestions[Math.max(0, active)]);
      }}>
      <Search size={17} aria-hidden="true" className="shrink-0 text-slate-500" />
      <input type="search" role="combobox" aria-label="Search Edmonton neighbourhoods" placeholder="Name, number, ward or district"
        className="min-h-10 min-w-0 flex-1 bg-transparent text-sm outline-none" value={query}
        aria-autocomplete="list" aria-expanded={expanded && !!suggestions.length}
        aria-controls={expanded ? 'neighbourhood-suggestions' : undefined}
        aria-activedescendant={expanded && active >= 0 ? `neighbourhood-suggestion-${active}` : undefined}
        onFocus={() => setOpen(true)} onChange={event => { change(event.target.value); setHighlight(-1); setOpen(true); }}
        onKeyDown={event => {
          if (event.key === 'Escape') { setOpen(false); return; }
          if (!suggestions.length || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
          event.preventDefault();
          setOpen(true);
          const delta = event.key === 'ArrowDown' ? 1 : active < 0 ? 0 : -1;
          setHighlight((active + delta + suggestions.length) % suggestions.length);
        }} />
      <button type="submit" disabled={!suggestions.length} className="min-h-9 rounded-md px-2 text-sm font-semibold text-indigo-700 disabled:opacity-50 dark:text-indigo-300">Search</button>
    </form>
    {expanded && <div className="absolute inset-x-0 top-full mt-1 rounded-lg border border-slate-200 bg-white p-1 shadow-lg dark:border-slate-700 dark:bg-slate-900">
      <ul id="neighbourhood-suggestions" role="listbox" aria-label="Neighbourhood suggestions" className="max-h-64 overflow-y-auto">
        {suggestions.map((record, index) => <li id={`neighbourhood-suggestion-${index}`} key={neighbourhoodKey(record)}
          role="option" aria-selected={index === active}
          className={index === active ? 'rounded-md bg-indigo-50 dark:bg-indigo-950' : ''}>
          <button type="button" className="flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-indigo-50 dark:hover:bg-indigo-950"
            onClick={() => pick(record)}>
            <MapPin size={15} aria-hidden="true" className="shrink-0 text-indigo-600 dark:text-indigo-300" />
            <span><span className="block font-semibold">{neighbourhoodName(record)}</span>
              <span className="block text-xs text-slate-500 dark:text-slate-400">{[record.ward, record.district].filter(Boolean).join(' · ')}</span></span>
          </button>
        </li>)}
      </ul>
      {!suggestions.length && <p className="px-2 py-2 text-sm text-slate-500" role="status">No matching neighbourhoods.</p>}
    </div>}
  </section>;
}

export default function CityNeighbourhoodDirectory({ title = 'Edmonton neighbourhoods' }: { title?: string }) {
  const [data, setData] = useState<CityNeighbourhood[]>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState<'map' | 'list'>('map');
  const [query, setQuery] = useState('');
  const filterDialog = useRef<HTMLDialogElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const filterHeading = useId();
  const filterTitle = 'Map settings';
  const [historical, setHistorical] = useState(false);
  const [ward, setWard] = useState('');
  const [district, setDistrict] = useState('');
  const [options, setOptions] = useState(boundaryDefaults);
  const [enabled, setEnabled] = useState<NeighbourhoodLayer[]>([]);
  const [permitYear, setPermitYear] = useState('');
  const setOption = <K extends keyof typeof boundaryDefaults,>(key: K, value: (typeof boundaryDefaults)[K]) =>
    setOptions(current => ({ ...current, [key]: value }));
  const changeFilter = (setter: (value: string) => void, value: string) => { setter(value); setPage(0); };
  const input = 'min-h-9 w-full rounded-md border border-slate-200 bg-transparent px-2 text-sm dark:border-slate-700';
  const [selected, setSelected] = useState('');
  const [selectedRecord, setSelectedRecord] = useState<{ kind: NeighbourhoodRecordKind; id: number } | null>(null);
  const openRecord = useCallback((kind: NeighbourhoodRecordKind, id: number) => setSelectedRecord({ kind, id }), []);
  const selectActivity = useCallback((selection: NeighbourhoodActivitySelection) => {
    if (selection.layer !== 'requests' && selection.record.id != null) {
      openRecord(selection.layer, selection.record.id);
    } else {
      setActivity(selection);
    }
  }, [openRecord]);
  const [activity, setActivity] = useState<NeighbourhoodActivitySelection | null>(null);
  const [compare, setCompare] = useState(false);
  const [comparison, setComparison] = useState<string[]>([]);
  const [comparisonMessage, setComparisonMessage] = useState('');
  const selectNeighbourhood = useCallback((key: string) => {
    setSelected(key);
    setActivity(null);
  }, []);
  useEffect(() => {
    if (!compare || !selected) return;
    if (comparison.includes(selected)) { setComparisonMessage(''); return; }
    if (comparison.length >= comparisonLimit) {
      setComparisonMessage(`You can compare up to ${comparisonLimit} neighbourhoods. Remove one to add another.`);
      return;
    }
    setComparison(current => current.includes(selected) || current.length >= comparisonLimit ? current : [...current, selected]);
  }, [compare, selected, comparison]);
  const [page, setPage] = useState(0);
  const changeGeographicFilter = (setter: (value: string) => void, value: string) => {
    changeFilter(setter, value);
    selectNeighbourhood('');
  };

  useEffect(() => {
    let active = true;
    getNeighbourhoods().then(({ results }) => {
      if (active) setData(results);
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [attempt]);

  const currentRecords = useMemo(() => {
    const date = today.format(new Date());
    return (data ?? []).filter(record =>
      (!record.start_date || record.start_date.slice(0, 10) <= date)
      && (!record.end_date || record.end_date.slice(0, 10) >= date));
  }, [data]);
  const eligibleRecords = historical ? (data ?? currentRecords) : currentRecords;
  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase('en-CA');
    return eligibleRecords.filter(record =>
      (!ward || record.ward === ward) && (!district || record.district === district)
      && [record.name, record.display_name, record.number, record.ward, record.district].some(value => value.toLocaleLowerCase('en-CA').includes(term)));
  }, [eligibleRecords, query, ward, district]);
  const previewRecords = useMemo(() => [...filtered].sort((left, right) =>
    neighbourhoodName(left).localeCompare(neighbourhoodName(right), 'en-CA')), [filtered]);
  const selectFromPreview = (key: string) => {
    selectNeighbourhood(key);
    requestAnimationFrame(() => previewHeading.current?.focus());
  };
  const comparedRecords = useMemo(() => comparison.flatMap(key => {
    const record = data?.find(item => neighbourhoodKey(item) === key);
    return record ? [record] : [];
  }), [data, comparison]);
  const mapRecords = useMemo(() => {
    if (!compare) return filtered;
    const keys = new Set(filtered.map(neighbourhoodKey));
    return [...filtered, ...comparedRecords.filter(record => !keys.has(neighbourhoodKey(record)))];
  }, [compare, filtered, comparedRecords]);
  const activeRecord = (compare ? mapRecords : filtered).find(record => neighbourhoodKey(record) === selected);
  const start = page * pageSize;
  const comparisonId = useId();
  const fields = activeRecord ? Object.entries(neighbourhoodFields)
    .filter(([label]) => label !== 'Description')
    .map(([label, value]) => [label, value(activeRecord)]) : [];

  return (
    <section className="home-panel mt-4 min-w-0" aria-labelledby="city-neighbourhood-directory">
      <div className="neighbourhood-toolbar">
        <div className="neighbourhood-title-search">
          <h2 id="city-neighbourhood-directory" className="home-section-title">{title}</h2>
          <NeighbourhoodSearch query={query} records={filtered} change={value => changeFilter(setQuery, value)}
            choose={record => { selectNeighbourhood(neighbourhoodKey(record)); setMode('map'); }} />
        </div>
        <div role="group" aria-label="Neighbourhood view" className="flex rounded-lg border border-slate-200 p-0.5 dark:border-slate-700">
          <button type="button" onClick={() => setMode('map')} aria-pressed={mode === 'map'}
            className={`inline-flex items-center gap-2 ${controls} ${mode === 'map' ? 'bg-indigo-50 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200' : ''}`}>
            <Map aria-hidden="true" className="h-4 w-4" />Map view
          </button>
          <button type="button" onClick={() => setMode('list')} aria-pressed={mode === 'list'}
            className={`inline-flex items-center gap-2 ${controls} ${mode === 'list' ? 'bg-indigo-50 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200' : ''}`}>
            <List aria-hidden="true" className="h-4 w-4" />List view
          </button>
          <button type="button" onClick={() => { setCompare(value => !value); setComparisonMessage(''); }} aria-pressed={compare}
            className={`inline-flex items-center gap-2 ${controls} ${compare ? 'bg-indigo-50 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200' : ''}`}>
            <Columns2 aria-hidden="true" className="h-4 w-4" />Compare
          </button>
        </div>
      </div>
      <div className="neighbourhood-data-filters" role="group" aria-label="Neighbourhood filters">
        {([['ward', 'Civic ward', ward, setWard, 'district', district], ['district', 'Planning district', district, setDistrict, 'ward', ward]] as const).map(([field, label, value, setter, otherField, otherValue]) => (
          <label key={field}>
            <span>{label}</span>
            <select aria-label={label} className={input} value={value} onChange={event => changeGeographicFilter(setter, event.target.value)}>
              <option value="">All</option>
              {[...new Set(eligibleRecords
                .filter(record => !otherValue || record[otherField] === otherValue)
                .map(record => record[field]).filter(Boolean))]
                .sort((left, right) => left.localeCompare(right, 'en-CA')).map(item => <option key={item}>{item}</option>)}
            </select>
          </label>
        ))}
        <label className="neighbourhood-history-filter">
          <input type="checkbox" checked={historical} onChange={event => { const includeHistorical = event.target.checked;
            setHistorical(includeHistorical);
            if (!includeHistorical) {
              const keepWard = !ward || currentRecords.some(record => record.ward === ward);
              if (!keepWard) setWard('');
              if (district && !currentRecords.some(record => record.district === district && (!keepWard || !ward || record.ward === ward))) setDistrict('');
            }
            setPage(0); }} />
          Include historical boundaries
        </label>
        <button type="button" className={controls} onClick={() => {
          setQuery(''); setWard(''); setDistrict(''); setHistorical(false); setPage(0);
          selectNeighbourhood(''); setComparison([]); setCompare(false); setComparisonMessage('');
        }}>Reset filters</button>
      </div>
      {(ward || district || historical || query.trim()) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs" aria-label="Applied filters" role="group">
          <span className="font-semibold">Applied filters</span>
          {([
            ['Civic ward', ward, setWard],
            ['Planning district', district, setDistrict],
            ['Search', query.trim(), setQuery],
          ] as const).filter(([, value]) => value).map(([label, value, setter]) => (
            <button key={label} type="button" aria-label={`Remove ${label} filter: ${value}`}
              onClick={() => (label === 'Search' ? changeFilter : changeGeographicFilter)(setter, '')} className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-1 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200">
              {label}: {value}<X size={13} aria-hidden="true" />
            </button>
          ))}
          {historical && <span>Historical boundaries included</span>}
        </div>
      )}
      <dialog ref={filterDialog} aria-labelledby={filterHeading}
        className="fixed bottom-auto left-1/2 right-auto top-1/2 !m-0 -translate-x-1/2 -translate-y-1/2 max-h-[84dvh] w-[calc(100%_-_1.5rem)] max-w-2xl overflow-auto rounded-xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/55 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
        <header className="sticky top-0 z-10 border-b border-slate-200 bg-white px-4 py-3 dark:border-slate-700 dark:bg-slate-900">
          <h3 id={filterHeading} className="text-base font-semibold">{filterTitle}</h3>
        </header>
        <div className="grid items-start gap-x-6 px-4 py-1 sm:grid-cols-2">
          <details className="py-3"><summary className="cursor-pointer text-sm font-semibold">Boundary style</summary>
            <div className="mt-2 space-y-2 text-xs">
              <label className="block">Colour by<select className={input} value={options.colourBy} onChange={event => setOption('colourBy', event.target.value)}>
                <option value="">Single colour</option><option value="ward">Civic ward</option><option value="district">Planning district</option>
              </select></label>
              {!options.colourBy && <label className="flex items-center justify-between gap-2">Fill colour
                <input type="color" value={options.colour} onChange={event => setOption('colour', event.target.value)} />
              </label>}
              <label className="block">Fill opacity <span className="float-right">{options.opacity}%</span>
                <input className="w-full" type="range" min="0" max="100" value={options.opacity} onChange={event => setOption('opacity', Number(event.target.value))} />
              </label>
              <label className="block">Boundary width <span className="float-right">{options.stroke} px</span>
                <input className="w-full" type="range" min=".5" max="5" step=".5" value={options.stroke} onChange={event => setOption('stroke', Number(event.target.value))} />
              </label>
            </div>
          </details>
          <details className="py-3"><summary className="cursor-pointer text-sm font-semibold">Hover details</summary>
            <div className="mt-2 space-y-2 text-xs">
              <label className="flex items-center gap-2"><input type="checkbox" checked={options.hover} onChange={event => setOption('hover', event.target.checked)} />Show on hover</label>
              {options.hover && <label className="block">Additional information<select className={input} value={options.hoverField} onChange={event => setOption('hoverField', event.target.value)}>
                <option value="ward">Civic ward</option><option value="district">Planning district</option><option value="number">Neighbourhood number</option>
              </select></label>}
            </div>
          </details>
        </div>
        <footer className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-slate-200 bg-white px-4 py-2 dark:border-slate-700 dark:bg-slate-900">
          <button type="button" className="min-h-10 text-xs font-semibold text-indigo-700 hover:underline dark:text-indigo-300" onClick={() => setOptions(boundaryDefaults)}>Reset appearance</button>
          <button type="button" onClick={() => filterDialog.current?.close()}
            className="min-h-10 rounded-md bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700">Done</button>
        </footer>
      </dialog>
      <div className={`mt-3 grid min-w-0 gap-4 ${compare ? "xl:grid-cols-[minmax(0,1fr)_360px]" : "xl:grid-cols-[minmax(0,1fr)_300px]"}`}>
        <div className="min-w-0">
          {error ? (
            <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
              <p role="status">City records are unavailable. Try again to reload the neighbourhood data.</p>
              <button type="button" className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300"
                onClick={() => { setError(false); setAttempt(value => value + 1); }}>Retry</button>
            </div>
          ) : !data ? (mode === 'list' && <p role="status" className="neighbourhood-list-loading">Loading neighbourhoods…</p>)
            : <p className="mb-3 text-sm text-slate-500 dark:text-slate-400">{filtered.length.toLocaleString('en-CA')} matching records</p>}
          {mode === 'map' ? (<>
            <Suspense fallback={<p role="status">Loading map…</p>}>
              <BoundaryMap records={mapRecords} boundaryRecords={eligibleRecords} ward={ward} district={district} loadingRecords={!data && !error} selected={selected} onOpenFilters={() => filterDialog.current?.showModal()} compared={compare ? comparison : undefined} onSelect={selectNeighbourhood} onActivitySelect={selectActivity} permitNeighbourhood={activeRecord?.name || ''} options={options} enabled={enabled} permitYear={permitYear}>
                <details className="neighbourhood-layer-legend" open>
                  <summary>Activity layers</summary>
                  <div role="group" aria-label="Activity layers">
                    {(Object.keys(neighbourhoodLayers) as NeighbourhoodLayer[]).map(key => (
                      <button key={key} type="button" aria-pressed={enabled.includes(key)} onClick={() =>
                        setEnabled(current => current.includes(key) ? current.filter(item => item !== key) : [...current, key])}>
                        <span style={{ backgroundColor: neighbourhoodLayers[key].colour }} aria-hidden="true" />
                        {neighbourhoodLayers[key].label}
                      </button>
                    ))}
                  </div>
                  {(enabled.includes('building') || enabled.includes('development')) && (
                    <label>Permit year
                      <select aria-label="Permit year" className={input} value={permitYear} onChange={event => setPermitYear(event.target.value)}>
                        <option value="">All years</option>
                        {Array.from({ length: 8 }, (_, index) => currentYear - index).map(year => <option key={year}>{year}</option>)}
                      </select>
                    </label>
                  )}
                  <details className="neighbourhood-layer-info">
                    <summary>About these layers</summary>
                    <dl>
                      {Object.values(neighbourhoodLayers).map(({ label, description }) => (
                        <div key={label}><dt>{label}</dt><dd>{description}</dd></div>
                      ))}
                    </dl>
                  </details>
                </details>
              </BoundaryMap>
            </Suspense>
          </>) : data && (filtered.length ? <>
            <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
              <table className="w-full min-w-[520px] text-left text-sm">
                <thead className="bg-slate-50 dark:bg-slate-800"><tr>{['Neighbourhood', 'Number', 'Civic ward', 'Planning district'].map(label => (
                  <th scope="col" key={label} className="px-3 py-2">{label}</th>
                ))}</tr></thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
                  {filtered.slice(start, start + pageSize).map(record => {
                    const key = neighbourhoodKey(record);
                    return <tr key={key} className={key === selected ? 'bg-indigo-50 dark:bg-indigo-950' : ''}>
                      <td className="px-3 py-2"><button type="button" aria-pressed={key === selected} onClick={() => selectNeighbourhood(key)}
                        className="font-semibold text-indigo-700 hover:underline dark:text-indigo-300">{neighbourhoodName(record)}</button></td>
                      <td className="px-3 py-2 tabular-nums">{record.number}</td>
                      <td className="px-3 py-2">{record.ward || '—'}</td>
                      <td className="px-3 py-2">{record.district || '—'}</td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>
            {filtered.length > pageSize && <div className="mt-2 flex items-center justify-end gap-2 text-xs">
              <button type="button" disabled={page === 0} onClick={() => setPage(value => value - 1)} className={controls}>Previous</button>
              <span>{start + 1}–{Math.min(start + pageSize, filtered.length)} of {filtered.length}</span>
              <button type="button" disabled={start + pageSize >= filtered.length} onClick={() => setPage(value => value + 1)} className={controls}>Next</button>
            </div>}
          </> : <p className="text-sm text-slate-500">No neighbourhoods match your search.</p>)}
        </div>
        {selectedRecord && <NeighbourhoodRecordDialog key={`${selectedRecord.kind}:${selectedRecord.id}`} {...selectedRecord} close={() => setSelectedRecord(null)} />}
        <MapDataPreview title="Neighbourhood preview" fitParent>
          {compare && <div className="space-y-1">
            <p className="text-sm">Select up to {comparisonLimit} neighbourhoods from the map or list.</p>
            <a href={`#${comparisonId}`} className="text-sm font-semibold text-indigo-700 underline dark:text-indigo-300">
              View comparison ({comparedRecords.length})
            </a>
            {comparisonMessage && <p role="status" className="text-sm text-slate-500 dark:text-slate-400">{comparisonMessage}</p>}
          </div>}
          {activity && <section aria-label="Selected activity" className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-700">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-semibold">{neighbourhoodLayers[activity.layer].label}</h4>
              <button type="button" onClick={() => setActivity(null)} className="text-xs font-semibold text-indigo-700 hover:underline dark:text-indigo-300">Clear</button>
            </div>
            <p className="break-words text-sm font-medium">{activity.record.address || activity.record.label || 'City record'}</p>
            <dl className="divide-y divide-slate-100 text-sm dark:divide-slate-700">
              {[
                ['Name', activity.record.address ? activity.record.label : ''],
                ['Neighbourhood', activity.record.neighbourhood],
                ['Category', activity.record.category], ['Status', activity.record.status],
                ['Date', activity.record.record_date], ['Requests', activity.record.count],
              ].filter(([, value]) => value != null && value !== '').map(([label, value]) =>
                <div key={label} className="flex items-baseline justify-between gap-3 py-1.5">
                  <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
                  <dd className="break-words text-right font-medium">{value}</dd>
                </div>
              )}
            </dl>
          </section>}
          {activeRecord && !compare ? <section aria-label="Selected neighbourhood">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h4 ref={previewHeading} tabIndex={-1} className="break-words font-semibold">{neighbourhoodName(activeRecord)}</h4>
              <button type="button" className={controls} onClick={() => selectFromPreview('')}>Back to neighbourhoods</button>
              {mode === 'list' && activeRecord.boundary && <button type="button" className={controls} onClick={() => setMode('map')}>Show boundary</button>}
            </div>
            <dl className="mt-2 divide-y divide-slate-100 text-sm dark:divide-slate-700">
              {fields.filter(([, value]) => value).map(([label, value]) => <div key={label} className="flex items-baseline justify-between gap-3 py-1.5">
                <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
                <dd className="break-words text-right font-medium">{value}</dd>
              </div>)}
            </dl>
            {activeRecord.description && <p className="mt-2 text-sm leading-relaxed">{activeRecord.description}</p>}
            <LocalActivity key={selected} name={activeRecord.name || neighbourhoodName(activeRecord)} openRecord={openRecord} />
          </section> : !activity && data && <section aria-label="Neighbourhood list">
            <h4 ref={previewHeading} tabIndex={-1} className="mb-1 text-sm font-semibold">
              {ward ? `Neighbourhoods in ${ward}` : district ? `Neighbourhoods in ${district}` : 'Neighbourhoods'}
            </h4>
            {previewRecords.length > 0 ? (
              <ul className="max-h-[22rem] divide-y divide-slate-100 overflow-y-auto dark:divide-slate-700 xl:max-h-none xl:overflow-visible">
                {previewRecords.map(record => {
                  const key = neighbourhoodKey(record);
                  return <li key={key}>
                    <button type="button" className={`w-full text-left ${controls}`} onClick={() => selectFromPreview(key)}>
                      {neighbourhoodName(record)}
                      {ward && record.district && <span className="block text-xs text-slate-500 dark:text-slate-400">{record.district}</span>}
                    </button>
                  </li>;
                })}
              </ul>
            ) : <p className="text-sm text-slate-500 dark:text-slate-400">No neighbourhoods match your filters.</p>}
          </section>}
        </MapDataPreview>
      </div>
      {compare && <NeighbourhoodComparison id={comparisonId} openRecord={openRecord} records={comparedRecords} selected={selected} choose={selectNeighbourhood}
        remove={key => {
          if (key === selected) selectNeighbourhood('');
          setComparison(current => current.filter(item => item !== key));
          setComparisonMessage('');
        }} />}
      <a href={source} target="_blank" rel="noreferrer" className="mt-3 inline-block text-xs font-semibold text-indigo-700 hover:underline dark:text-indigo-300">City of Edmonton neighbourhood dataset</a>
    </section>
  );
}
