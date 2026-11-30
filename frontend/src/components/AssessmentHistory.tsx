import { useEffect, useState } from 'react';
import { getAssessmentHistory } from '../api/cityData';

const currency = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });
const number = new Intl.NumberFormat('en-CA');

function HistoryRecords({ scope, value, showAvailable = false }: { scope: 'account' | 'neighbourhood'; value: string; showAvailable?: boolean }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof getAssessmentHistory>>>();
  const [error, setError] = useState(false);
  useEffect(() => {
    const request = new AbortController();
    const load = () => getAssessmentHistory(scope, value, request.signal)
      .then(result => { if (!request.signal.aborted) setData(result); })
      .catch(() => { if (!request.signal.aborted) setError(true); });
    const timer = showAvailable ? window.setTimeout(load, 250) : undefined;
    if (!showAvailable) void load();
    return () => {
      window.clearTimeout(timer);
      request.abort();
    };
  }, [scope, value, showAvailable]);

  if (showAvailable && !data?.years.length) return null;

  if (error) return <p role="status" className="mt-2 text-xs text-slate-500">Assessment history could not be loaded.</p>;
  if (!data) return <p role="status" className="mt-2 text-xs text-slate-500">Loading assessment history…</p>;
  if (!data.available) return <p className="mt-2 text-xs text-slate-500">Assessment history will appear after the first completed historical sync.</p>;
  if (!data.years.length) return <p className="mt-2 text-xs text-slate-500">No matching historical assessments.</p>;

  const neighbourhood = scope === 'neighbourhood';
  const maximum = Math.max(1, ...data.years.map(year => year.assessed_value));
  const records = <div className="mt-2 space-y-2">
    {data.staged && <p className="text-xs text-slate-500 dark:text-slate-400">Showing saved records from an incomplete import.</p>}
    <table className="w-full text-left text-xs">
      <thead><tr className="border-b border-slate-200 dark:border-slate-700">
        <th scope="col" className="pb-1">Year</th>
        <th scope="col" className="pb-1 text-right">{neighbourhood ? 'Residential average' : 'Assessed value'}</th>
        {neighbourhood && <th scope="col" className="pb-1 pl-2 text-right">Records</th>}
      </tr></thead>
      <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
        {data.years.map(row => <tr key={`${row.assessment_year}:${row.assessed_value}`}>
          <th scope="row" className="py-1 font-medium">{row.assessment_year}</th>
          <td className="py-1 pl-2 text-right tabular-nums">
            <span>{currency.format(row.assessed_value)}</span>
            <span aria-hidden="true" className="ml-auto mt-0.5 block h-1 rounded bg-indigo-500" style={{ width: `${Math.max(0, row.assessed_value) / maximum * 100}%` }} />
          </td>
          {neighbourhood && <td className="py-1 pl-2 text-right tabular-nums">{number.format(row.count ?? 0)}</td>}
        </tr>)}
      </tbody>
    </table>
    <a href={data.source_url} target="_blank" rel="noreferrer" className="inline-block text-xs font-semibold text-indigo-700 hover:underline dark:text-indigo-300">
      City historical assessment dataset
    </a>
  </div>;
  return showAvailable ? <section aria-label="Assessment history" className="mt-2 rounded-md border border-slate-200 px-2 py-1.5 dark:border-slate-700">
    <h6 className="text-xs font-semibold">Assessment history</h6>
    {records}
  </section> : records;
}

export default function AssessmentHistory({ scope, value, showAvailable = false }: { scope: 'account' | 'neighbourhood'; value: string; showAvailable?: boolean }) {
  const [open, setOpen] = useState(false);
  if (showAvailable) return <HistoryRecords key={`${scope}:${value}`} scope={scope} value={value} showAvailable />;
  return <details className="mt-2 rounded-md border border-slate-200 px-2 py-1.5 dark:border-slate-700"
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-xs font-semibold text-indigo-700 dark:text-indigo-300">Assessment history</summary>
    {open && <HistoryRecords key={`${scope}:${value}`} scope={scope} value={value} />}
  </details>;
}
