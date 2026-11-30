import { Building2, LoaderCircle } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getAddressContext, getCityData, type AssessmentPoint, type CityResult, type CityRow } from '../../api/cityData';
import { NeighbourhoodRecordDialog } from '../../components/NeighbourhoodRecords';
import type { PropertyPin } from '../../components/AssessmentMap';
import AssessmentHistory, { currentAssessment } from '../../components/AssessmentHistory';
import { readCityIntelligenceRoute, updateCityIntelligenceRoute, type CityIntelligenceRoute } from '../../lib/cityIntelligenceRoute';
import PropertyAddressSearch from '../../components/PropertyAddressSearch';
import PageHeader from '../../components/shared/PageHeader';

const AssessmentMap = lazy(() => import('../../components/AssessmentMap'));

const sources = ['assessment', 'parcels', 'property', 'suites', 'zoning', 'overlays'] as const;
const zoningFields = [
  { source: 'zoning', field: 'zoning_bylaw', label: 'Zoning' },
  { source: 'overlays', field: 'zoning_overlay', label: 'Zoning overlays' },
] as const;
type ZoningSource = (typeof zoningFields)[number]['source'];
type LookupSource = (typeof sources)[number];
type Lookup = Partial<Record<LookupSource, CityResult | null>>;
const currency = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });
const card = 'home-panel min-w-0';
const fields: Record<string, string> = {
  neighbourhood: 'Neighbourhood', ward: 'Civic ward', account_number: 'Account number', suite: 'Suite',
  value: 'Municipal assessment', year: 'Assessment year', assessment_class: 'Assessment class', assessment_class_2: 'Assessment class 2',
  assessment_class_3: 'Assessment class 3', tax_class: 'Tax class',
  plan: 'Plan', block: 'Block', lot: 'Lot', legal_unit: 'Legal unit', legal_description: 'Legal description', lot_area: 'Lot size (as reported)', gross_area: 'Gross building area (as reported)',
  building_type: 'Building type', built_year: 'Year built', garage: 'Garage', object_type: 'Parcel type', status: 'Address status',
  latitude: 'Latitude', longitude: 'Longitude',
};
const suiteFields = {
  job_number: 'Suite permit number', permit_type: 'Suite permit type',
  permit_address: 'Suite permit address', dwelling_units: 'Dwelling units added', description: 'Suite permit description', issued: 'Suite permit issued',
  building_type: 'Building type',
};

const sentenceCaseFields = new Set([
  'neighbourhood', 'ward', 'assessment_class', 'assessment_class_2', 'assessment_class_3', 'building_type', 'object_type', 'status', 'permit_type', 'description',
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
  const text = field === 'suite' ? unitKey(value) : String(value).trim();
  if (field === 'value') return Number.isFinite(Number(text)) ? `${currency.format(Number(text))} CAD` : text;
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

function MapPropertyResults({ point, year }: { point: AssessmentPoint; year?: string | null }) {
  const [lookup, setLookup] = useState<Lookup>();
  const row: CityRow = {
    address: point.address ?? null, account_number: point.account_number ?? null, suite: point.suite ?? null,
    value: point.value, neighbourhood: point.neighbourhood, ward: point.ward ?? null,
    assessment_class: point.assessment_class ?? null, assessment_class_2: point.assessment_class_2 ?? null,
    assessment_class_3: point.assessment_class_3 ?? null, tax_class: point.tax_class ?? null, garage: point.garage ?? null,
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
          && (source === 'suites' || !record.suite || unitKey(record.suite) === unitKey(point.suite)),
        ) };
      }
      setLookup(context);
    }, 250);
    return () => { window.clearTimeout(timer); request.abort(); };
  }, [point]);
  return <>
    <PropertySearchResults lookup={{ ...lookup, assessment: { source_url: 'https://data.edmonton.ca/d/q7d6-ambg', year, records: [row] } }} />
    {!lookup && <PendingPropertyFields labels={contextFieldLabels} />}
  </>;
}

function lookupPins(lookup: Lookup | null) {
  const pins = new Map<string, PropertyPin | undefined>();
  for (const source of ['assessment', 'property', 'parcels'] as const) {
    for (const row of lookup?.[source]?.records ?? []) {
      const key = civicAddress(row);
      const lat = Number(row.latitude);
      const lng = Number(row.longitude);
      if (!key || pins.get(key)) continue;
      if (lat >= 53.25 && lat <= 53.77 && lng >= -113.85 && lng <= -113.15) {
        pins.set(key, { lat, lng, address: typeof row.address === 'string' ? row.address : key });
      } else {
        pins.set(key, undefined);
      }
    }
  }
  return pins;
}

const unitOrder = new Intl.Collator('en-CA', { numeric: true });

function unitKey(suite: CityRow[string] | undefined) {
  return suite == null ? '' : String(suite).trim().replace(/^(?:UNIT|SUITE|STE)\s+/i, '').replace(/^#\s*/, '').toUpperCase();
}

function PropertySearchResults({ lookup, locate }: {
  lookup: Lookup; locate?: { pins: ReadonlyMap<string, PropertyPin | undefined>; choose: (key: string) => void };
}) {
  const [selectedUnits, setSelectedUnits] = useState<Record<string, string>>({});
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
    {[...properties].map(([key, { address, records: addressRecords, suites: addressSuites, zoning, overlays }]) => {
      const units = [...new Set(addressRecords.map(row => unitKey(row.suite)).filter(Boolean))].sort(unitOrder.compare);
      const unit = units.length > 1 ? (units.includes(selectedUnits[key]) ? selectedUnits[key] : units[0]) : '';
      const unitAccounts = new Set(addressRecords.filter(row => unitKey(row.suite) === unit)
        .flatMap(row => row.account_number ? [String(row.account_number)] : []));
      const belongsToUnit = (row: CityRow) => {
        const suite = unitKey(row.suite);
        if (suite) return suite === unit;
        return !row.account_number || unitAccounts.has(String(row.account_number));
      };
      const records = unit ? addressRecords.filter(belongsToUnit) : addressRecords;
      const suites = unit ? addressSuites.filter(belongsToUnit) : addressSuites;
      const accounts = [...new Set(records.flatMap(row => typeof row.account_number === 'string' && row.account_number ? [row.account_number] : []))];
      return <div className="space-y-2 border-b border-slate-200 pb-3 last:border-b-0 dark:border-slate-700" key={key}>
        <div className="flex items-baseline justify-between gap-2">
          <h5 className="min-w-0 break-words font-semibold">{address}</h5>
          {locate?.pins.get(key) && <button type="button" onClick={() => locate.choose(key)}
            className="shrink-0 text-xs font-semibold text-indigo-700 underline dark:text-indigo-300">Pin on map</button>}
        </div>
        {unit && <div role="group" aria-label={`Units at ${address}`} className="flex flex-wrap gap-1.5">
          {units.map(option => <button key={option} type="button" aria-pressed={option === unit}
            onClick={() => setSelectedUnits(current => ({ ...current, [key]: option }))}
            className="min-h-8 rounded-md border border-slate-200 px-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 aria-pressed:border-indigo-200 aria-pressed:bg-indigo-50 aria-pressed:text-indigo-800 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 dark:aria-pressed:border-indigo-700 dark:aria-pressed:bg-indigo-950 dark:aria-pressed:text-indigo-200">
            #{option}
          </button>)}
        </div>}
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
              if (!unit && field !== 'suite' && record.suite) variants.add(`Suite ${record.suite}`);
              if (!unit && field !== 'account_number' && record.account_number && accounts.length > 1) variants.add(`Account ${record.account_number}`);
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
            const matches = new Map<string, { id: number; code: string; name: string }>();
            for (const row of source === 'zoning' ? zoning : overlays) {
              if (typeof row[field] === 'string' && typeof row.record_id === 'number' && !matches.has(row[field])) {
                matches.set(row[field], { id: row.record_id, code: String(row.overlay_code || row[field]), name: String(row.overlay_name || row[field]) });
              }
            }
            const codes = source === 'zoning' && !matches.size
              ? [...new Set(records.flatMap(row => typeof row.zoning === 'string' && row.zoning.trim() ? [row.zoning.trim()] : []))]
              : [];
            if (!matches.size && !codes.length) return null;
            const links = [...matches].map(([text, { id, code, name }]) => (
              <button key={id} type="button" onClick={() => setSelectedZone({ kind: source, id })}
                title={source === 'overlays' ? name : undefined}
                aria-label={source === 'overlays' && code !== name ? `${code} · ${name}` : undefined}
                className="break-words text-right font-semibold text-indigo-700 underline underline-offset-2 hover:text-indigo-900 dark:text-indigo-300 dark:hover:text-indigo-100">
                {source === 'overlays' ? code : text}
              </button>
            ));
            return <div key={source} className={detailRow}>
              <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
              <dd className="space-y-1 break-words text-right">
                {codes.map(code => <div key={code}>{code}</div>)}
                {source === 'overlays'
                  ? <ul className="list-inside list-disc space-y-1">{links.map(link => <li key={link.key}>{link}</li>)}</ul>
                  : links.map(link => <div key={link.key}>{link}</div>)}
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
        {accounts.map(account => <AssessmentHistory key={account} scope="account" value={account} showAvailable
          current={currentAssessment(lookup.assessment?.year, lookup.assessment?.records?.find(row => row.account_number === account)?.value)} />)}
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
  const [restoredRoute, setRestoredRoute] = useState(() => ({ version: 0, route: readCityIntelligenceRoute(window.location) }));
  useEffect(() => {
    const restore = () => setRestoredRoute(current => ({ version: current.version + 1, route: readCityIntelligenceRoute(window.location) }));
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  return <CityIntelligenceWorkspace key={restoredRoute.version} initialRoute={restoredRoute.route} />;
}

function CityIntelligenceWorkspace({ initialRoute }: { initialRoute: CityIntelligenceRoute }) {
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const searchRequest = useRef<AbortController | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchedAddress, setSearchedAddress] = useState('');
  const [pinAddress, setPinAddress] = useState('');
  const pins = useMemo(() => lookupPins(lookup), [lookup]);
  const searchPin = searching ? undefined : pins.get(pinAddress || searchedAddress)
    ?? (pins.size === 1 ? pins.values().next().value : undefined);
  const clearLookup = useCallback(() => {
    searchRequest.current?.abort();
    setSearching(false);
    setLookup(null);
    setPinAddress('');
  }, []);
  useEffect(() => () => searchRequest.current?.abort(), []);

  const searchAddress = useCallback(async (streetAddress: string, updateUrl = true) => {
    if (updateUrl) updateCityIntelligenceRoute({ view: 'Map', address: streetAddress });
    searchRequest.current?.abort();
    const request = new AbortController();
    searchRequest.current = request;
    setSearching(true);
    setLookup(null);
    setSearchedAddress(addressIdentity(streetAddress));
    setPinAddress('');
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
  }, []);

  useEffect(() => {
    if (initialRoute.address) void searchAddress(initialRoute.address, false);
  }, [initialRoute, searchAddress]);

  return (
    <div className="mx-auto max-w-[1600px] space-y-4 px-4 py-4 sm:px-6 lg:px-8">
      <PageHeader category="Market" title="Edmonton City Intelligence" description="Explore Edmonton assessments and look up property details by address." icon={Building2} accent="from-indigo-600 to-indigo-500" />
      <section className={card} aria-labelledby="city-address-heading">
        <h2 id="city-address-heading" className="home-section-title">Assessment and property lookup</h2>
        <PropertyAddressSearch initialAddress={initialRoute.address} searching={searching} search={searchAddress} />
      </section>

      <Suspense fallback={<p role="status" className={card}>Loading assessment map…</p>}>
        <AssessmentMap initialRoute={initialRoute} searchPin={searchPin} onSelect={clearLookup} renderProperty={(point, year) => point.address
          ? <MapPropertyResults key={JSON.stringify([point.account_number, point.address, point.suite, point.lat, point.lng])} point={point} year={year} />
          : null} preview={(searching || lookup) ? <section aria-label="Address search results" className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-700">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-semibold">Address search results</h4>
              <button type="button" onClick={() => { clearLookup(); updateCityIntelligenceRoute({ address: '' }); }} className="text-xs font-semibold text-indigo-700 underline dark:text-indigo-300">Clear search</button>
            </div>
            {lookup && (!searching || Object.values(lookup).some(result => result?.records?.length)) && <PropertySearchResults lookup={lookup} locate={!searching && pins.size > 1 ? { pins, choose: key => { setPinAddress(key); updateCityIntelligenceRoute({ view: 'Map', address: key }); } } : undefined} />}
            {searching && <PendingPropertyFields labels={[
              ...(lookup?.assessment === undefined ? ['Municipal assessment'] : []),
              ...(lookup?.property === undefined ? contextFieldLabels : []),
            ]} />}
          </section> : null} />
      </Suspense>
    </div>
  );
}
