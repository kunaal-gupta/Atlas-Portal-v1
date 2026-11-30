import { Building2, Search } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { citySourceLabels, getCityData, type CityResult, type CityRow } from '../../api/cityData';
import PageHeader from '../../components/shared/PageHeader';

const AssessmentMap = lazy(() => import('../../components/AssessmentMap'));

const sources = ['assessment', 'property'] as const;
type LookupSource = (typeof sources)[number];
const currency = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });
const number = new Intl.NumberFormat('en-CA');
const card = 'home-panel min-w-0';
const fields: Record<string, string> = {
  suite: 'Unit', neighbourhood: 'Neighbourhood', value: 'Municipal assessment',
  year: 'Assessment year', assessment_class: 'Assessment class', lot_area: 'Lot area (as reported)',
  building_type: 'Building type', built_year: 'Year built',
};

function formatted(value: CityRow[string] | undefined, money = false) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return 'Unavailable';
  return money ? currency.format(Number(value)) : number.format(Number(value));
}

function SourceLink({ result }: { result: CityResult }) {
  return <a className="mt-3 inline-block text-xs font-semibold text-indigo-700 hover:underline dark:text-indigo-300" href={result.source_url} target="_blank" rel="noreferrer">City of Edmonton dataset</a>;
}

export default function CityIntelligencePage() {
  const [assessment, setAssessment] = useState<CityResult | null>();
  const [address, setAddress] = useState('');
  const [lookup, setLookup] = useState<Partial<Record<LookupSource, CityResult | null>> | null>(null);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    let active = true;
    getCityData('assessment', 'summary')
      .then(result => { if (active) setAssessment(result); })
      .catch(() => { if (active) setAssessment(null); });
    return () => { active = false; };
  }, []);

  return (
    <div className="mx-auto max-w-[1400px] space-y-4 px-5 py-4 lg:px-10">
      <PageHeader category="Market" title="Edmonton City Intelligence" description="Explore Edmonton assessments and look up property details by address." icon={Building2} accent="from-indigo-600 to-indigo-500" />
      <section className={card} aria-labelledby="city-address-heading">
        <h2 id="city-address-heading" className="home-section-title">Assessment and property lookup</h2>
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={async event => {
          event.preventDefault();
          setSearching(true);
          setLookup(null);
          const results = await Promise.all(sources.map(async source => {
            try { return [source, await getCityData(source, 'lookup', { address: address.trim() })] as const; }
            catch { return [source, null] as const; }
          }));
          setLookup(Object.fromEntries(results));
          setSearching(false);
        }}>
          <input required aria-label="Edmonton address" placeholder="Street number and street name" value={address} onChange={event => setAddress(event.target.value)}
            maxLength={90} className="min-h-10 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900" />
          <button disabled={searching} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-indigo-700 px-3 text-sm font-semibold text-white"><Search className="h-4 w-4" />{searching ? 'Searching…' : 'Search'}</button>
        </form>
      </section>

      <Suspense fallback={<p role="status" className={card}>Loading assessment map…</p>}>
        <AssessmentMap preview={<>
          {(searching || lookup) && <section aria-label="Address search results" className="space-y-2 border-b border-slate-200 pb-3 dark:border-slate-700">
            <h4 className="text-sm font-semibold">Address search results</h4>
            {searching && <p role="status" className="text-sm text-slate-500">Searching…</p>}
            {lookup && <div className="space-y-2">
              {sources.map(source => {
                const result = lookup[source];
                return <section key={source} className="min-w-0 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
                  <h5 className="text-sm font-semibold">{citySourceLabels[source]}</h5>
                  {!result ? <p className="text-sm text-slate-500">Dataset unavailable for this search.</p> : <>
                    {result.records?.length ? <ul className="divide-y divide-slate-200 dark:divide-slate-700">
                      {result.records.map((row, index) => <li key={index} className="py-2 text-sm">
                        <p className="font-semibold">{row.address || [row.number, row.street].filter(Boolean).join(' ')}</p>
                        <dl className="mt-1 space-y-1">{Object.entries(fields).map(([key, label]) => row[key] != null && row[key] !== '' && (
                          <div key={key} className="flex justify-between gap-2"><dt className="text-xs text-slate-500 dark:text-slate-400">{label}</dt><dd className="break-words text-right font-medium">{key === 'value' ? formatted(row[key], true) : row[key]}</dd></div>
                        ))}</dl>
                      </li>)}
                    </ul> : <p className="text-sm text-slate-500">No matching city records.</p>}
                    <SourceLink result={result} />
                  </>}
                </section>;
              })}
            </div>}
          </section>}
          <section aria-labelledby="city-assessments-heading" className="space-y-2">
            <h4 id="city-assessments-heading" className="text-sm font-semibold">Residential assessments</h4>
            {assessment === undefined ? <p role="status">Loading assessments…</p> : !assessment ? <p className="text-sm text-slate-500">City assessment data is unavailable.</p> : <>
              <p className="text-sm text-slate-500">{assessment.year ? `Assessment year ${assessment.year}` : 'The dataset does not identify the assessment year.'} Municipal assessments differ from sale prices.</p>
              <dl className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2 dark:bg-slate-800">
                <div><dt className="text-xs">Assessment records</dt><dd className="text-base font-semibold">{formatted(assessment.totals?.records)}</dd></div>
                <div><dt className="text-xs">Average assessed value</dt><dd className="text-base font-semibold">{formatted(assessment.totals?.average_assessment, true)}</dd></div>
              </dl>
              {!!assessment.neighbourhoods?.length && <div className="overflow-x-auto"><table className="w-full text-left text-xs">
                <caption className="sr-only">Neighbourhoods with the most residential assessment records</caption>
                <thead><tr><th scope="col">Neighbourhood</th><th scope="col" className="text-right">Records</th><th scope="col" className="text-right">Average assessment</th></tr></thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-700">{assessment.neighbourhoods.map(row => <tr key={row.neighbourhood}><td className="py-1 pr-2">{row.neighbourhood}</td><td className="text-right tabular-nums">{formatted(row.records)}</td><td className="text-right tabular-nums">{formatted(row.average_assessment, true)}</td></tr>)}</tbody>
              </table></div>}
              <SourceLink result={assessment} />
            </>}
          </section>
        </>} />
      </Suspense>
    </div>
  );
}
