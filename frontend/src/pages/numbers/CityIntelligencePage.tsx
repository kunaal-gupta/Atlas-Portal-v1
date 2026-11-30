import { Building2, LoaderCircle, Search } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { getAddressContext, getCityData, type AssessmentPoint, type CityResult, type CityRow } from '../../api/cityData';
import { NeighbourhoodRecordDialog } from '../../components/NeighbourhoodRecords';
import AssessmentHistory from '../../components/AssessmentHistory';
import PageHeader from '../../components/shared/PageHeader';

const AssessmentMap = lazy(() => import('../../components/AssessmentMap'));

const sources = ['assessment', 'parcels', 'property', 'suites', 'zoning', 'overlays'] as const;
const zoningFields = [
  { source: 'zoning', field: 'zoning_bylaw', label: 'Zoning bylaws' },
  { source: 'overlays', field: 'zoning_overlay', label: 'Zoning overlays' },
] as const;
type ZoningSource = (typeof zoningFields)[number]['source'];
type LookupSource = (typeof sources)[number];
type Lookup = Partial<Record<LookupSource, CityResult | null>>;
const currency = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });
const number = new Intl.NumberFormat('en-CA');
const card = 'home-panel min-w-0';
const fields: Record<string, string> = {
  neighbourhood: 'Neighbourhood', ward: 'Civic ward', account_number: 'Account number', suite: 'Suite',
  value: 'Municipal assessment', year: 'Assessment year', assessment_class: 'Assessment class',
  plan: 'Plan', block: 'Block', lot: 'Lot', legal_unit: 'Legal unit', legal_description: 'Legal description', zoning: 'Zoning', lot_area: 'Lot size (as reported)', gross_area: 'Gross building area (as reported)',
  building_type: 'Building type', built_year: 'Year built', garage: 'Garage', object_type: 'Parcel type', status: 'Address status',
  latitude: 'Latitude', longitude: 'Longitude',
};
const suiteFields = {
  job_number: 'Suite permit number', permit_type: 'Suite permit type',
  permit_address: 'Suite permit address', dwelling_units: 'Dwelling units added', description: 'Suite permit description', issued: 'Suite permit issued',
  building_type: 'Building type',
};

const sentenceCaseFields = new Set([
  'neighbourhood', 'ward', 'assessment_class', 'building_type', 'object_type', 'status', 'permit_type', 'description',
]);

const detailRow = 'grid grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] gap-2 py-1.5';

const streetSuffixes: Record<string, string> = { ST: 'STREET', AVE: 'AVENUE', RD: 'ROAD', DR: 'DRIVE',
  BLVD: 'BOULEVARD', CRES: 'CRESCENT', CRT: 'COURT', PL: 'PLACE', TR: 'TRAIL', CL: 'CLOSE' };

function addressIdentity(address: string) {
  const parts = address.normalize('NFKC').toUpperCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
  if (parts.at(-1) === 'EDMONTON') parts.pop();
  const index = parts.length - (/^(NW|NE|SW|SE)$/.test(parts.at(-1) ?? '') ? 2 : 1);
  if (parts.length >= 3 && streetSuffixes[parts[index]]) parts[index] = streetSuffixes[parts[index]];
  return parts.join(' ');
}

function valueText(field: string, value: NonNullable<CityRow[string]>) {
  const text = String(value).trim();
  if (field === 'value') return Number.isFinite(Number(text)) ? `${formatted(value, true)} CAD` : text;
  if (field === 'garage') {
    if (/^(Y|YES|TRUE)$/i.test(text)) return 'Yes';
    if (/^(N|NO|FALSE)$/i.test(text)) return 'No';
  }
  if (sentenceCaseFields.has(field)) {
    return text.toLocaleLowerCase('en-CA').replace(/\p{L}/u, letter => letter.toLocaleUpperCase('en-CA'));
  }
  return text;
}

function legalFields(record: CityRow): CityRow {
  if (typeof record.legal_description !== 'string') return record;
  const parsed = { ...record };
  const residue = record.legal_description.replace(/\b(Plan|Block|Lot|Unit):\s*([\w-]+)/gi, (_, label: string, value: string) => {
    const field = label.toLowerCase();
    parsed[field === 'unit' ? 'legal_unit' : field] = value;
    return '';
  });
  if (/^[\s,;]*$/.test(residue)) parsed.legal_description = null;
  return parsed;
}

function civicAddress(record: CityRow) {
  return addressIdentity(String(record.address_key || record.address || [record.number, record.street].filter(Boolean).join(' ')))
    .replace(/^(?:BSMT|BASEMENT)(?: SUITE)? (?=\d)/, '');
}

function loadContext(address: string, signal?: AbortSignal) {
  return getAddressContext(address, signal).catch(() => ({ parcels: null, property: null, suites: null, zoning: null, overlays: null }));
}

function PendingPropertyFields({ labels }: { labels: string[] }) {
  return <div role="status" className="space-y-1 border-t border-slate-200 pt-2 text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
    <p className="flex items-center gap-2">
      <LoaderCircle aria-hidden="true" className="h-3.5 w-3.5 motion-safe:animate-spin" />
      Loading remaining property details…
    </p>
    <ul className="space-y-1">
      {labels.map(label => <li key={label} className="flex items-center justify-between gap-2 py-1">
        <span>{label}</span>
        <span aria-hidden="true" className="h-2 w-16 rounded bg-slate-200 motion-safe:animate-pulse dark:bg-slate-700" />
      </li>)}
    </ul>
  </div>;
}

const contextFieldLabels = ['Zoning bylaws', 'Zoning overlays', 'Lot size', 'Gross building area', 'Year built', 'Secondary suite permits'];

function MapPropertyResults({ point }: { point: AssessmentPoint }) {
  const [lookup, setLookup] = useState<Lookup>();
  const row: CityRow = {
    address: point.address ?? null, account_number: point.account_number ?? null, suite: point.suite ?? null,
    value: point.value, neighbourhood: point.neighbourhood, ward: point.ward ?? null,
    assessment_class: point.assessment_class ?? null, garage: point.garage ?? null,
    latitude: point.lat, longitude: point.lng,
  };
  useEffect(() => {
    if (!point.address) return;
    const request = new AbortController();
    const address = point.address;
    const timer = window.setTimeout(async () => {
      const context = await loadContext(address, request.signal);
      if (request.signal.aborted) return;
      for (const source of ['property', 'parcels', 'suites'] as const) {
        const result = context[source];
        if (!result) continue;
        context[source] = { ...result, records: result.records?.filter(record =>
          civicAddress(record) === addressIdentity(address)
          && (!record.account_number || !point.account_number || String(record.account_number) === point.account_number)
          && (source === 'suites' || !record.suite || String(record.suite).trim().toUpperCase() === point.suite?.trim().toUpperCase()),
        ) };
      }
      setLookup(context);
    }, 250);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [point]);
  return <>
    <PropertySearchResults lookup={{ ...lookup, assessment: { source_url: 'https://data.edmonton.ca/d/q7d6-ambg', records: [row] } }} />
    {!lookup && <PendingPropertyFields labels={contextFieldLabels} />}
  </>;
}

function formatted(value: CityRow[string] | undefined, money = false) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return 'Unavailable';
  return money ? currency.format(Number(value)) : number.format(Number(value));
}

function SourceLink({ result }: { result: CityResult }) {
  return <a className="mt-3 inline-block text-xs font-semibold text-indigo-700 hover:underline dark:text-indigo-300" href={result.source_url} target="_blank" rel="noreferrer">City of Edmonton dataset</a>;
}

function PropertySearchResults({ lookup }: { lookup: Lookup }) {
  const [selectedZone, setSelectedZone] = useState<{ kind: ZoningSource; id: number } | null>(null);
  const properties = new Map<string, { address: string; records: CityRow[]; suites: CityRow[]; zoning: CityRow[]; overlays: CityRow[] }>();
  const links = new Set<string>();
  for (const source of sources) {
    const result = lookup[source];
    for (const record of result?.records ?? []) {
      const address = String(record.address || [record.number, record.street].filter(Boolean).join(' '));
      if (!address) continue;
      const key = civicAddress(record);
      const property = properties.get(key) ?? { address: source === 'suites' && key !== addressIdentity(address) ? key : address, records: [], suites: [], zoning: [], overlays: [] };
      if (source === 'suites') {
        property.suites.push({ ...record, permit_address: record.permit_address || address });
        if (!property.records.some(row => row.neighbourhood) && record.neighbourhood) {
          property.records.push({ neighbourhood: record.neighbourhood });
        }
      } else if (source === 'zoning' || source === 'overlays') property[source].push(record);
      else property.records.push(legalFields(record));
      properties.set(key, property);
      if (result?.source_url) links.add(result.source_url);
    }
  }
  if (!properties.size) return <p className="text-sm text-slate-500 dark:text-slate-400">
    {Object.values(lookup).some(Boolean) ? 'No matching city records.' : 'Property records could not be loaded. Try again.'}
  </p>;

  return <>
    {selectedZone && <NeighbourhoodRecordDialog {...selectedZone} close={() => setSelectedZone(null)} />}
    {[...properties].map(([key, { address, records, suites, zoning, overlays }]) => {
      const accounts = [...new Set(records.flatMap(row => typeof row.account_number === 'string' && row.account_number ? [row.account_number] : []))];
      return <div className="space-y-2 border-b border-slate-200 pb-3 last:border-b-0 dark:border-slate-700" key={key}>
        <h5 className="break-words font-semibold">{address}</h5>
        {(records.length > 0 || zoning.length > 0 || overlays.length > 0) && <dl className="divide-y divide-slate-100 text-sm dark:divide-slate-700">
          {Object.entries(fields).map(([field, label]) => {
            const values = new Map<string, { text: string; variants: Set<string> }>();
            for (const record of records) {
              const value = record[field];
              if (value == null || value === '') continue;
              const text = valueText(field, value);
              if (!text) continue;
              const identity = text.normalize('NFKC').toLocaleUpperCase('en-CA');
              const entry = values.get(identity) ?? { text, variants: new Set<string>() };
              const { variants } = entry;
              if (field !== 'suite' && record.suite) variants.add(`Suite ${record.suite}`);
              if (field !== 'account_number' && record.account_number && accounts.length > 1) variants.add(`Account ${record.account_number}`);
              values.set(identity, entry);
            }
            if (!values.size) return null;
            return <div key={field} className={detailRow}>
              <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
              <dd className="space-y-1 break-words text-right font-medium">
                {[...values.values()].map(({ text, variants }) => <div key={text}>{text}
                  {values.size > 1 && variants.size > 0 && <small className="block font-normal text-slate-500 dark:text-slate-400">{[...variants].join(' · ')}</small>}
                </div>)}
              </dd>
            </div>;
          })}
          {zoningFields.map(({ source, field, label }) => {
            const matches = new Map<string, number>();
            for (const row of source === 'zoning' ? zoning : overlays) {
              if (typeof row[field] === 'string' && typeof row.record_id === 'number' && !matches.has(row[field])) {
                matches.set(row[field], row.record_id);
              }
            }
            if (!matches.size) return null;
            return <div key={source} className={detailRow}>
              <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
              <dd className="space-y-1 text-right">
                {[...matches].map(([text, id]) => <div key={id}>
                  <button type="button" onClick={() => setSelectedZone({ kind: source, id })}
                    className="break-words text-right font-semibold text-indigo-700 underline underline-offset-2 hover:text-indigo-900 dark:text-indigo-300 dark:hover:text-indigo-100">{text}</button>
                </div>)}
              </dd>
            </div>;
          })}
        </dl>}
        {suites.length > 0 && <div className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700">
          <h6 className="text-sm font-semibold">Secondary suite</h6>
          {suites.map((suite, index) => <dl key={`${suite.job_number ?? 'permit'}:${index}`}
            className="divide-y divide-slate-100 rounded-lg border border-slate-200 px-3 text-sm dark:divide-slate-700 dark:border-slate-700">
            {Object.entries(suiteFields).map(([field, label]) => {
              const value = suite[field];
              const text = value == null ? '' : valueText(field, value);
              if (!text) return null;
              if (field === 'description') return <div key={field} className="py-1.5">
                <dt className="sr-only">{label}</dt>
                <dd>
                  <details>
                    <summary className="cursor-pointer text-xs font-medium text-indigo-700 dark:text-indigo-300">{label}</summary>
                    <p className="mt-2 break-words">{text}</p>
                  </details>
                </dd>
              </div>;
              return <div key={field} className={detailRow}>
                <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
                <dd className="break-words text-right font-medium">{text}</dd>
              </div>;
            })}
          </dl>)}
        </div>}
        {accounts.map(account => <AssessmentHistory key={account} scope="account" value={account} />)}
      </div>;
    })}
    {links.size > 0 && <details className="text-xs text-slate-500 dark:text-slate-400">
      <summary className="cursor-pointer">City data sources</summary>
      <ul className="mt-1 space-y-1">{[...links].map(url => <li key={url}><a href={url} target="_blank" rel="noreferrer"
        className="text-indigo-700 hover:underline dark:text-indigo-300">{url.split('/').at(-1)}</a></li>)}</ul>
    </details>}
  </>;
}

export default function CityIntelligencePage() {
  const [assessment, setAssessment] = useState<CityResult | null>();
  const [address, setAddress] = useState('');
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const searchRequest = useRef<AbortController | null>(null);
  const [searching, setSearching] = useState(false);
  const clearLookup = useCallback(() => {
    searchRequest.current?.abort();
    setSearching(false);
    setLookup(null);
  }, []);
  useEffect(() => () => searchRequest.current?.abort(), []);
  const [neighbourhoodQuery, setNeighbourhoodQuery] = useState('');

  useEffect(() => {
    let active = true;
    getCityData('assessment', 'summary')
      .then(result => { if (active) setAssessment(result); })
      .catch(() => { if (active) setAssessment(null); });
    return () => { active = false; };
  }, []);

  const neighbourhoods = assessment?.neighbourhoods ?? [];
  const visibleNeighbourhoods = neighbourhoods.filter(row =>
    String(row.neighbourhood ?? '').toLocaleLowerCase('en-CA').includes(neighbourhoodQuery.trim().toLocaleLowerCase('en-CA')),
  );

  return (
    <div className="mx-auto max-w-[1600px] space-y-4 px-4 py-4 sm:px-6 lg:px-8">
      <PageHeader category="Market" title="Edmonton City Intelligence" description="Explore Edmonton assessments and look up property details by address." icon={Building2} accent="from-indigo-600 to-indigo-500" />
      <section className={card} aria-labelledby="city-address-heading">
        <h2 id="city-address-heading" className="home-section-title">Assessment and property lookup</h2>
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={async event => {
          event.preventDefault();
          searchRequest.current?.abort();
          const request = new AbortController();
          searchRequest.current = request;
          setSearching(true);
          setLookup(null);
          const streetAddress = address.trim();
          await Promise.all([
            getCityData('assessment', 'lookup', { address: streetAddress }, request.signal).catch(() => null)
              .then(assessment => {
                if (!request.signal.aborted) setLookup(current => ({ ...current, assessment }));
              }),
            loadContext(streetAddress, request.signal).then(context => {
              if (!request.signal.aborted) setLookup(current => ({ ...current, ...context }));
            }),
          ]);
          if (request.signal.aborted) return;
          setSearching(false);
        }}>
          <input required aria-label="Edmonton address" placeholder="Street number and street name" value={address} onChange={event => setAddress(event.target.value)}
            maxLength={90} className="min-h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900" />
          <button disabled={searching} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-indigo-700 px-3 text-sm font-semibold text-white"><Search className="h-4 w-4" />{searching ? 'Searching…' : 'Search'}</button>
        </form>
      </section>

      <Suspense fallback={<p role="status" className={card}>Loading assessment map…</p>}>
        <AssessmentMap onSelect={clearLookup} renderProperty={point => point.address
          ? <MapPropertyResults key={JSON.stringify([point.account_number, point.address, point.suite, point.lat, point.lng])} point={point} />
          : null} preview={(searching || lookup) ? <section aria-label="Address search results" className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-700">
            <h4 className="text-sm font-semibold">Address search results</h4>
            {lookup && (!searching || Object.values(lookup).some(result => result?.records?.length)) && <PropertySearchResults lookup={lookup} />}
            {searching && <PendingPropertyFields labels={[
              ...(lookup?.assessment === undefined ? ['Municipal assessment'] : []),
              ...(lookup?.property === undefined ? contextFieldLabels : []),
            ]} />}
          </section> : null} />
      </Suspense>
      <section aria-labelledby="city-assessments-heading" className={`${card} space-y-2`}>
        <h2 id="city-assessments-heading" className="home-section-title">Residential assessments</h2>
        {assessment === undefined ? <p role="status">Loading assessments…</p> : !assessment ? <p className="text-sm text-slate-500">City assessment data is unavailable.</p> : <>
          <p className="text-sm text-slate-500">{assessment.year ? `Assessment year ${assessment.year}` : 'The dataset does not identify the assessment year.'} Municipal assessments differ from sale prices.</p>
          <dl className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2 dark:bg-slate-800">
            <div><dt className="text-xs">Assessment records</dt><dd className="text-base font-semibold">{formatted(assessment.totals?.records)}</dd></div>
            <div><dt className="text-xs">Average assessed value</dt><dd className="text-base font-semibold">{formatted(assessment.totals?.average_assessment, true)}</dd></div>
          </dl>
          {!!neighbourhoods.length && <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input type="search" aria-label="Filter neighbourhood assessments" placeholder="Find a neighbourhood"
                value={neighbourhoodQuery} onChange={event => setNeighbourhoodQuery(event.target.value)}
                className="min-h-9 rounded-md border border-slate-200 bg-transparent px-3 text-sm dark:border-slate-700" />
              <p role="status" className="text-xs text-slate-500 dark:text-slate-400">
                {number.format(visibleNeighbourhoods.length)} of {number.format(neighbourhoods.length)} neighbourhoods
              </p>
            </div>
            {visibleNeighbourhoods.length ? <div role="region" tabIndex={0} aria-label="Residential assessments by neighbourhood"
              className="max-h-96 overflow-auto rounded-lg border border-slate-200 dark:border-slate-700">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Residential assessment records and average values by neighbourhood</caption>
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800"><tr><th scope="col" className="p-2">Neighbourhood</th><th scope="col" className="p-2 text-right">Records</th><th scope="col" className="p-2 text-right">Average assessment</th></tr></thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-700">{visibleNeighbourhoods.map(row => <tr key={String(row.neighbourhood)}><td className="p-2">{row.neighbourhood}</td><td className="p-2 text-right tabular-nums">{formatted(row.records)}</td><td className="p-2 text-right tabular-nums">{formatted(row.average_assessment, true)}</td></tr>)}</tbody>
              </table>
            </div> : <p className="text-sm text-slate-500">No matching neighbourhoods.</p>}
          </>}
          <SourceLink result={assessment} />
        </>}
      </section>
    </div>
  );
}
