import { Building2, Search } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { getAddressContext, getCityData, type CityResult, type CityRow } from '../../api/cityData';
import AssessmentHistory from '../../components/AssessmentHistory';
import PageHeader from '../../components/shared/PageHeader';

const AssessmentMap = lazy(() => import('../../components/AssessmentMap'));

const sources = ['assessment', 'parcels', 'property', 'suites'] as const;
type LookupSource = (typeof sources)[number];
const currency = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });
const number = new Intl.NumberFormat('en-CA');
const card = 'home-panel min-w-0';
const fields: Record<string, string> = {
  neighbourhood: 'Neighbourhood', ward: 'Civic ward', account_number: 'Account number', suite: 'Suite',
  value: 'Municipal assessment', year: 'Assessment year', assessment_class: 'Assessment class',
  legal_description: 'Legal description', zoning: 'Zoning', lot_area: 'Lot size (as reported)', gross_area: 'Gross building area',
  building_type: 'Building type', built_year: 'Year built', garage: 'Garage', object_type: 'Parcel type', status: 'Address status',
  latitude: 'Latitude', longitude: 'Longitude', job_number: 'Suite permit number', permit_type: 'Suite permit type',
  permit_address: 'Suite permit address', dwelling_units: 'Dwelling units added', description: 'Suite permit description', issued: 'Suite permit issued',
};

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
  if (field === 'value') return formatted(value, true);
  if (field === 'garage') {
    if (value === true || /^(Y|YES|TRUE)$/i.test(String(value))) return 'Yes';
    if (value === false || /^(N|NO|FALSE)$/i.test(String(value))) return 'No';
  }
  return String(value);
}


function formatted(value: CityRow[string] | undefined, money = false) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return 'Unavailable';
  return money ? currency.format(Number(value)) : number.format(Number(value));
}

function SourceLink({ result }: { result: CityResult }) {
  return <a className="mt-3 inline-block text-xs font-semibold text-indigo-700 hover:underline dark:text-indigo-300" href={result.source_url} target="_blank" rel="noreferrer">City of Edmonton dataset</a>;
}

function PropertySearchResults({ lookup }: { lookup: Partial<Record<LookupSource, CityResult | null>> }) {
  const properties = new Map<string, { address: string; records: CityRow[] }>();
  const links = new Set<string>();
  for (const source of sources) {
    const result = lookup[source];
    for (const record of result?.records ?? []) {
      const address = String(record.address || [record.number, record.street].filter(Boolean).join(' '));
      if (!address) continue;
      const key = addressIdentity(String(record.address_key || address));
      const property = properties.get(key) ?? { address, records: [] };
      property.records.push(record);
      properties.set(key, property);
      if (result?.source_url) links.add(result.source_url);
    }
  }
  if (!properties.size) return <p className="text-sm text-slate-500 dark:text-slate-400">
    {Object.values(lookup).some(Boolean) ? 'No matching city records.' : 'Property records could not be loaded. Try again.'}
  </p>;

  return <>
    {[...properties].map(([key, { address, records }]) => {
      const accounts = [...new Set(records.flatMap(row => typeof row.account_number === 'string' && row.account_number ? [row.account_number] : []))];
      const multipleUnits = accounts.length > 1 || new Set(records.flatMap(row => row.suite ? [String(row.suite)] : [])).size > 1;
      return <div className="space-y-2 border-b border-slate-200 pb-3 last:border-b-0 dark:border-slate-700" key={key}>
        <h5 className="break-words font-semibold">{address}</h5>
        <dl className="divide-y divide-slate-100 text-sm dark:divide-slate-700">
          {Object.entries(fields).map(([field, label]) => {
            const values = new Map<string, { text: string; variants: Set<string> }>();
            for (const record of records) {
              const value = record[field];
              if (value == null || value === '') continue;
              const text = valueText(field, value);
              const identity = text.normalize('NFKC').toLocaleUpperCase('en-CA');
              const entry = values.get(identity) ?? { text, variants: new Set<string>() };
              const { variants } = entry;
              if (field !== 'suite' && record.suite) variants.add(`Suite ${record.suite}`);
              if (field !== 'account_number' && record.account_number && accounts.length > 1) variants.add(`Account ${record.account_number}`);
              values.set(identity, entry);
            }
            if (!values.size) return null;
            return <div key={field} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] gap-2 py-1.5">
              <dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt>
              <dd className="space-y-1 break-words text-right font-medium">
                {[...values.values()].map(({ text, variants }) => <div key={text}>{text}
                  {(multipleUnits || values.size > 1) && variants.size > 0 && <small className="block font-normal text-slate-500 dark:text-slate-400">{[...variants].join(' · ')}</small>}
                </div>)}
              </dd>
            </div>;
          })}
        </dl>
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
  const [lookup, setLookup] = useState<Partial<Record<LookupSource, CityResult | null>> | null>(null);
  const [searching, setSearching] = useState(false);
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
          setSearching(true);
          setLookup(null);
          const streetAddress = address.trim();
          const [assessment, context] = await Promise.all([
            getCityData('assessment', 'lookup', { address: streetAddress }).catch(() => null),
            getAddressContext(streetAddress).catch(() => ({ parcels: null, property: null, suites: null })),
          ]);
          const property = context.property?.records?.length ? context.property
            : await getCityData('property', 'lookup', { address: streetAddress }).catch(() => context.property);
          setLookup({ ...context, assessment, property });
          setSearching(false);
        }}>
          <input required aria-label="Edmonton address" placeholder="Street number and street name" value={address} onChange={event => setAddress(event.target.value)}
            maxLength={90} className="min-h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900" />
          <button disabled={searching} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-indigo-700 px-3 text-sm font-semibold text-white"><Search className="h-4 w-4" />{searching ? 'Searching…' : 'Search'}</button>
        </form>
      </section>

      <Suspense fallback={<p role="status" className={card}>Loading assessment map…</p>}>
        <AssessmentMap preview={(searching || lookup) ? <section aria-label="Address search results" className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-700">
            <h4 className="text-sm font-semibold">Address search results</h4>
            {searching && <p role="status" className="text-sm text-slate-500">Searching…</p>}
            {lookup && <PropertySearchResults lookup={lookup} />}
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
