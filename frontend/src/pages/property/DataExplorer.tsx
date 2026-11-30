import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type SortingState } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Columns3, Download, FileText, ListFilter, MapPin, Maximize, Search, X } from 'lucide-react';
import { usePortalUser } from '../../components/auth/AuthContext';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getMunicipalExplorer, municipalExplorerUrl, type ExplorerData, type ExplorerRow,
  type LookupChoice, type MunicipalLayer,
} from '../../api/propertyIntelligence';

const number = new Intl.NumberFormat('en-CA');
const button = 'pi-button';
const field = 'pi-input';
const headings: Record<string, string> = {
  row_id: 'Row ID', city_file_number: 'City file number', neighbourhood_id: 'Neighbourhood ID',
  construction_value: 'Construction value', neighbourhood_numberr: 'Neighbourhood number', bia: 'BIA',
};
const preferredColumns: Record<string, string[]> = {
  boundaries: ['descriptive_name', 'neighbourhood_number', 'civic_ward_name', 'district'],
  parcels: ['house_number', 'street_name', 'neighbourhood_name', 'status'],
  building: ['address', 'work_type', 'construction_value', 'issue_date'],
  development: ['address', 'permit_type', 'status', 'permit_date'],
  zoning: ['zoning', 'description', 'agreement_no', 'date_ext'],
  overlays: ['overlay_code', 'overlay_descr', 'bylaw_no', 'special_area'],
  suites: ['address', 'neighbourhood', 'permit_type', 'permit_issued_date'],
  historic: ['name_of_historic_resource', 'building_address', 'neighbourhood', 'construction_completion_year'],
  assessments: ['house_number', 'street_name', 'neighbourhood', 'assessed_value'],
  properties: ['house_number', 'street_name', 'year_built', 'total_gross_area'],
  renewal: ['neighbourhood', 'type', 'construction_year_start', 'construction_year_end'],
  requests: ['service_category', 'neighbourhood', 'request_status', 'date_created'],
};
export function sentence(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
}
function label(id: string) {
  return headings[id] ?? sentence(id.replaceAll('_', ' '));
}
function cell(value: unknown, kind?: string) {
  if (value == null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (kind === 'date' && typeof value === 'string') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.valueOf())) return new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeZone: 'America/Edmonton' }).format(parsed);
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return typeof value === 'number' ? number.format(value) : String(value);
}
type Saved = { name: string; query: string; filters: Record<string, string>; sort: SortingState };
const storageKey = (dataset: string, email: string) => `atlas-property-filters:${email}:${dataset}`;
function readSaved(key: string): Saved[] {
  try { return JSON.parse(localStorage.getItem(key) ?? '[]') as Saved[]; }
  catch { return []; }
}

function DatasetTable({ dataset, layers, select, onMap, split, toggleSplit, selectedRecord }: {
  dataset: MunicipalLayer; layers: MunicipalLayer[]; select: (key: string) => void; onMap: (record: LookupChoice) => void; split: boolean; toggleSplit: () => void; selectedRecord?: number;
}) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [sorting, setSorting] = useState<SortingState>([]);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [filterField, setFilterField] = useState('');
  const [filterValue, setFilterValue] = useState('');
  const [visible, setVisible] = useState<string[]>();
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(25);
  const [data, setData] = useState<ExplorerData>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(false);
  const [detail, setDetail] = useState<ExplorerRow>();
  const [detailError, setDetailError] = useState(false);
  const key = storageKey(dataset.key, usePortalUser()?.email ?? "");
  const [saved, setSaved] = useState(() => readSaved(key));
  const [savedName, setSavedName] = useState('');
  const [retry, setRetry] = useState(0);
  const panel = useRef<HTMLElement>(null);
  const params = useMemo(() => ({
    q: query,
    sort: sorting[0] ? `${sorting[0].desc ? '-' : ''}${sorting[0].id}` : '',
    ...Object.fromEntries(Object.entries(filters).map(([key, value]) => [`filter_${key}`, value])),
  }), [query, sorting, filters]);

  useEffect(() => {
    const timer = window.setTimeout(() => { setQuery(search.trim()); setPage(1); }, 280);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    const request = new AbortController();
    setBusy(true);
    setError(false);
    getMunicipalExplorer(dataset.key, {
      ...params, page: String(page), size: String(size), ...(visible ? { columns: visible.join(',') } : {}),
    }, request.signal).then(result => { if (!request.signal.aborted) setData(result); })
      .catch(() => { if (!request.signal.aborted) setError(true); })
      .finally(() => { if (!request.signal.aborted) setBusy(false); });
    return () => request.abort();
  }, [dataset.key, page, params, retry, size, visible]);

  const available = data?.columns ?? [];
  const preferred = preferredColumns[dataset.key].filter(id => available.some(item => item.id === id));
  const enabled = visible ?? [...preferred, ...available.map(item => item.id).filter(id => !preferred.includes(id))];
  const detailId = detail?.record.id;
  useEffect(() => {
    if (detailId == null) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDetail(undefined);
    };
    window.addEventListener('keydown', closeOnEscape);
    const request = new AbortController();
    setDetailError(false);
    getMunicipalExplorer(dataset.key, { record: String(detailId) }, request.signal)
      .then(result => {
        if (request.signal.aborted) return;
        if (result.results[0]) setDetail(result.results[0]); else setDetailError(true);
      })
      .catch(() => { if (!request.signal.aborted) setDetailError(true); });
    return () => {
      request.abort();
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [dataset.key, detailId]);
  const selectedFilter = available.find(column => column.id === filterField);
  const columns: ColumnDef<ExplorerRow>[] = enabled.flatMap(id => available.filter(item => item.id === id)).map(item => ({
    id: item.id, accessorFn: row => row.values[item.id], header: label(item.id), enableSorting: item.kind !== 'geometry',
    cell: context => {
      const value = cell(context.getValue(), item.kind);
      return <span title={value.length < 200 ? value : undefined}>{value.length > 140 ? `${value.slice(0, 137)}…` : value}</span>;
    },
  }));
  columns.push({
    id: 'actions', header: 'Actions', enableSorting: false,
    cell: ({ row }) => <div className="flex items-center gap-2">
      <button type="button" className="pi-row-action" aria-label="Details" title="Details" onClick={() => setDetail(row.original)}><FileText size={16} /></button>
      {row.original.record.center && <button type="button" className="pi-row-action" aria-label="View on map" title="View on map" onClick={() => onMap(row.original.record)}><MapPin size={16} /></button>}
    </div>,
  });
  const table = useReactTable({
    data: data?.results ?? [], columns, state: { sorting }, manualSorting: true, manualPagination: true, manualFiltering: true,
    enableMultiSort: false, getCoreRowModel: getCoreRowModel(),
    onSortingChange: update => { setSorting(update); setPage(1); },
    getRowId: row => String(row.record.id),
  });

  const exportUrl = (format: 'csv' | 'excel') => municipalExplorerUrl(dataset.key, {
    ...params, columns: enabled.join(','), export: format,
  });
  function persist(items: Saved[]) {
    setSaved(items);
    try { localStorage.setItem(key, JSON.stringify(items)); } catch { /* Session state remains available. */ }
  }

  return <section ref={panel} className="pi-panel pi-data-panel min-w-0" aria-label={dataset.label} aria-busy={busy}>
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="sr-only">{sentence(dataset.label)}</h2>
        <select className="pi-input pi-dataset-select" aria-label="Dataset" value={dataset.key} onChange={event => select(event.target.value)}>
          {[...new Set(layers.map(item => item.group))].map(group => <optgroup key={group} label={sentence(group)}>
            {layers.filter(item => item.group === group).map(item => <option key={item.key} value={item.key}>{sentence(item.label)}</option>)}
          </optgroup>)}
        </select>
        <p className="pi-muted">{data?.source_rows == null ? 'No published records' : `${number.format(data.source_rows)} published records`}
          {data?.imported_at && ` · Updated ${new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeZone: 'America/Edmonton' }).format(new Date(data.imported_at))}`}
        </p>
      </div>
      <div className="flex gap-2">
        <button type="button" className={button} onClick={toggleSplit} aria-pressed={split}><MapPin size={15} />{split ? 'Table only' : 'Map + table'}</button>
        <button type="button" className={button} onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : panel.current?.requestFullscreen())?.catch(() => {})} title="Toggle fullscreen"><Maximize size={15} /><span className="sr-only">Toggle table fullscreen</span></button>
      </div>
    </header>

    <div className="pi-search mt-4"><Search size={18} /><input aria-label="Search records" placeholder="Search records" maxLength={150} value={search} onChange={event => setSearch(event.target.value)} /></div>
    <div className="pi-tools mt-3">
      <details className="pi-menu">
        <summary className={button}><ListFilter size={15} />Filters{Object.keys(filters).length > 0 && ` (${Object.keys(filters).length})`}</summary>
        <form className="pi-menu-body space-y-2" onSubmit={event => {
          event.preventDefault();
          if (filterField && filterValue.trim()) { setFilters(current => ({ ...current, [filterField]: filterValue.trim() })); setPage(1); }
        }}>
          <select aria-label="Filter column" className={field} value={filterField} onChange={event => { setFilterField(event.target.value); setFilterValue(''); }}>
            <option value="">Select a column</option>
            {available.filter(item => item.kind !== 'geometry').map(item => <option key={item.id} value={item.id}>{label(item.id)}</option>)}
          </select>
          {selectedFilter?.kind === 'boolean' ? <select aria-label="Filter value" className={field} value={filterValue} onChange={event => setFilterValue(event.target.value)}>
            <option value="">Select a value</option><option value="true">Yes</option><option value="false">No</option>
          </select> : <input className={field} aria-label="Filter value" placeholder="Filter value" value={filterValue}
            type={selectedFilter?.kind === 'date' ? 'date' : selectedFilter?.kind === 'number' ? 'number' : 'text'} step="any" onChange={event => setFilterValue(event.target.value)} />}
          <button className={button} disabled={!filterField || !filterValue.trim()}>Apply filter</button>
        </form>
      </details>
      <details className="pi-menu">
        <summary className={button}><Columns3 size={15} />Columns</summary>
        <div className="pi-menu-body max-h-64 overflow-auto">
          {available.map(item => <label key={item.id} className="flex items-center gap-2 py-1 text-sm"><input type="checkbox" checked={enabled.includes(item.id)}
            disabled={enabled.length === 1 && enabled.includes(item.id)} onChange={event => setVisible(event.target.checked ? available.map(column => column.id).filter(id => enabled.includes(id) || id === item.id) : enabled.filter(id => id !== item.id))} />{label(item.id)}</label>)}
        </div>
      </details>
      <details className="pi-menu">
        <summary className={button}><Download size={15} />Export</summary>
        <div className="pi-menu-body grid gap-2">
          {enabled.length && data?.source_rows != null ? <><a className={button} href={exportUrl('csv')}>Download CSV</a><a className={button} href={exportUrl('excel')}>Download Excel XML</a></> : <p className="pi-muted">No published data to export.</p>}
          <p className="pi-muted">All matching rows in the selected columns.</p>
        </div>
      </details>
      <details className="pi-menu">
        <summary className={button}>Saved filters</summary>
        <div className="pi-menu-body space-y-2">
          <form className="flex gap-2" onSubmit={event => {
            event.preventDefault();
            if (!savedName.trim()) return;
            persist([...saved.filter(item => item.name !== savedName.trim()), { name: savedName.trim(), query: search, filters, sort: sorting }]);
            setSavedName('');
          }}>
            <input className={field} aria-label="Filter name" placeholder="Name this filter" maxLength={50} value={savedName} onChange={event => setSavedName(event.target.value)} />
            <button className={button}>Save</button>
          </form>
          {saved.map(item => <div key={item.name} className="flex justify-between gap-2">
            <button type="button" className="pi-text-button" onClick={() => { setSearch(item.query); setQuery(item.query); setFilters(item.filters); setSorting(item.sort); setPage(1); }}>{item.name}</button>
            <button type="button" aria-label={`Remove ${item.name}`} onClick={() => persist(saved.filter(filter => filter.name !== item.name))}><X size={14} /></button>
          </div>)}
        </div>
      </details>
    </div>
    {!!Object.keys(filters).length && <div className="mt-3 flex flex-wrap gap-2">{Object.entries(filters).map(([key, value]) => <button key={key} type="button" className={button}
      onClick={() => { setFilters(current => Object.fromEntries(Object.entries(current).filter(([name]) => name !== key))); setPage(1); }}><span>{label(key)} · {value}</span><X size={13} /></button>)}</div>}

    <div className="pi-table-scroll mt-4" tabIndex={0} role="region" aria-label="Scrollable dataset table" aria-busy={busy}>
      {error ? <p className="pi-empty" role="alert">Records couldn’t be loaded. <button className="pi-text-button" onClick={() => setRetry(value => value + 1)}>Try again</button></p>
        : !data && busy ? <div className="pi-skeleton h-48" aria-label="Loading records" />
        : <table className="pi-table">
          <thead>{table.getHeaderGroups().map(group => <tr key={group.id}>{group.headers.map(header => {
            const sorted = header.column.getIsSorted();
            return <th key={header.id} scope="col" className={header.id === "actions" ? "pi-action-column" : undefined} aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : undefined}>
              {header.column.getCanSort() ? <button type="button" onClick={header.column.getToggleSortingHandler()}>{flexRender(header.column.columnDef.header, header.getContext())}
                {sorted === 'asc' ? <ArrowUp size={13} /> : sorted === 'desc' ? <ArrowDown size={13} /> : null}</button>
                : flexRender(header.column.columnDef.header, header.getContext())}
            </th>;
          })}</tr>)}</thead>
          <tbody>{table.getRowModel().rows.map(row => <tr key={row.id} className={selectedRecord === row.original.record.id ? "pi-selected-row" : undefined}>{row.getVisibleCells().map(item => <td key={item.id} className={item.column.id === "actions" ? "pi-action-column" : undefined}>{flexRender(item.column.columnDef.cell, item.getContext())}</td>)}</tr>)}</tbody>
        </table>}
      {!busy && !error && !data?.results.length && <p className="pi-empty">No matching records.</p>}
    </div>
    <footer className="mt-3 flex flex-wrap items-center justify-between gap-2">
      <label className="pi-muted flex items-center gap-2">Rows per page <select className={field} value={size} onChange={event => { setSize(Number(event.target.value)); setPage(1); }}>
        {[25, 50, 100].map(value => <option key={value}>{value}</option>)}</select></label>
      <div className="flex items-center gap-2">
        <button type="button" className={button} aria-label="Previous page" disabled={page === 1 || busy} onClick={() => setPage(value => value - 1)}><ChevronLeft size={16} /></button>
        <span className="pi-muted" aria-live="polite">Page {page}</span>
        <button type="button" className={button} aria-label="Next page" disabled={!data?.has_next || busy} onClick={() => setPage(value => value + 1)}><ChevronRight size={16} /></button>
      </div>
    </footer>

    {detail && <aside className="pi-record-drawer" aria-label="Record details">
      <div className="flex items-start justify-between gap-3"><div><p className="pi-muted">{sentence(dataset.label)}</p><h3 className="pi-title">{detail.record.address || detail.record.label || 'Record details'}</h3></div>
        <button type="button" className={button} onClick={() => setDetail(undefined)} aria-label="Close record details"><X size={17} /></button>
      </div>
      {detailError && <p className="pi-muted" role="status">The full record is unavailable.</p>}
      <dl className="pi-detail-grid mt-4">{available.filter(item => item.id in detail.values).map(item => <div key={item.id}><dt>{label(item.id)}</dt><dd>{cell(detail.values[item.id], item.kind)}</dd></div>)}</dl>
      {detail.record.center && <button className={button} type="button" onClick={() => { onMap(detail.record); setDetail(undefined); }}><MapPin size={15} />View on map</button>}
    </aside>}
  </section>;
}

export default function DataExplorer({ layers, onMap, split, toggleSplit, selected, select, selectedRecord }: {
  layers: MunicipalLayer[]; onMap: (record: LookupChoice) => void; split: boolean; toggleSplit: () => void;
  selected: string; selectedRecord?: number; select: (key: string) => void;
}) {
  const dataset = layers.find(item => item.key === selected) ?? layers[0];
  if (!dataset) return null;
  return <DatasetTable key={dataset.key} dataset={dataset} layers={layers} select={select}
    onMap={onMap} split={split} toggleSplit={toggleSplit} selectedRecord={selectedRecord} />;
}
