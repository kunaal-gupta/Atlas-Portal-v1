import { ChartNoAxesColumn, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { getAssessmentHistory } from '../api/cityData';

const currency = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 });
const number = new Intl.NumberFormat('en-CA');

const axisCurrency = new Intl.NumberFormat('en-CA', {
  style: 'currency', currency: 'CAD', notation: 'compact', maximumFractionDigits: 2,
});

type AnnualAssessment = { assessment_year: number; assessed_value: number };

export function currentAssessment(year: string | null | undefined, value: number | string | boolean | null | undefined): AnnualAssessment | undefined {
  if (!year || !/^\d{4}$/.test(year) || value == null || typeof value === 'boolean' || String(value).trim() === '') return;
  const amount = Number(value);
  if (Number.isFinite(amount)) return { assessment_year: Number(year), assessed_value: amount };
}

function AssessmentTimeline({ years, current }: { years: AnnualAssessment[]; current?: AnnualAssessment }) {
  const [hovered, setHovered] = useState<AnnualAssessment | null>(null);
  const highlighted = current ?? years[years.length - 1];
  const sameAssessment = (row: AnnualAssessment) => row.assessment_year === highlighted.assessment_year
    && row.assessed_value === highlighted.assessed_value;
  const points = current && !years.some(sameAssessment)
    ? [...years, current].sort((a, b) => a.assessment_year - b.assessment_year)
    : years;
  const labels = [...new Set(points.map(row => row.assessment_year))];
  const firstYear = labels[0];
  const lastYear = labels[labels.length - 1];
  const average = years.reduce((sum, row) => sum + row.assessed_value, 0) / years.length;
  const minimum = Math.min(0, ...points.map(row => row.assessed_value));
  const maximum = Math.max(minimum + 1, ...points.map(row => row.assessed_value));
  const left = 67;
  const right = 382;
  const top = 40;
  const bottom = 158;
  const x = (year: number) => firstYear === lastYear ? (left + right) / 2 :
    left + (year - firstYear) / (lastYear - firstYear) * (right - left);
  const y = (value: number) => bottom - (value - minimum) / (maximum - minimum) * (bottom - top);
  const rotateYears = labels.some((year, index) => index > 0 && x(year) - x(labels[index - 1]) < 32);
  const currentLabel = current ? 'Current' : 'Latest';
  const plotCenter = (left + right) / 2;
  const averageX = Math.abs(x(highlighted.assessment_year) - plotCenter) < 13 ? plotCenter - 16 : plotCenter;
  const hoverX = hovered ? x(hovered.assessment_year) : 0;
  const hoverY = hovered ? y(hovered.assessed_value) : 0;
  const trend = current && current.assessment_year > years[years.length - 1].assessment_year ? points : years;

  return <svg role="group" aria-label="Assessment timeline, year on the horizontal axis and assessed value in CAD on the vertical axis"
    viewBox="0 0 402 214" className="block w-full text-slate-600 dark:text-slate-400" onPointerLeave={() => setHovered(null)}>
    <text x={left} y="16" fill="currentColor" fontSize="12">Assessed value (CAD)</text>
    <text x={left} y="31" fill="currentColor" fontSize="11" className="font-semibold text-teal-700 dark:text-teal-300">Average {currency.format(average)}</text>
    <text x={right} y="31" textAnchor="end" fill="currentColor" fontSize="11"
      className="font-semibold text-orange-700 dark:text-orange-300">{currentLabel} {currency.format(highlighted.assessed_value)}</text>
    {[maximum, (maximum + minimum) / 2, minimum].map(value => <g key={value}>
      <line x1={left} x2={right} y1={y(value)} y2={y(value)} stroke="currentColor" opacity=".25" />
      <text x={left - 8} y={y(value) + 4} textAnchor="end" fill="currentColor" fontSize="12">{axisCurrency.format(value)}</text>
    </g>)}
    <line x1={left} x2={left} y1={top} y2={bottom} stroke="currentColor" opacity=".4" />
    {labels.map(year => <text key={year} x={x(year)} y={bottom + 15}
      transform={rotateYears ? `rotate(-55 ${x(year)} ${bottom + 15})` : undefined}
      textAnchor={rotateYears ? 'end' : 'middle'} fill="currentColor" fontSize={rotateYears ? 10 : 12}>{year}</text>)}
    <text x={(left + right) / 2} y="206" textAnchor="middle" fill="currentColor" fontSize="12">Year</text>
    <line x1={left} x2={right} y1={y(average)} y2={y(average)} className="text-teal-700 dark:text-teal-300"
      stroke="currentColor" strokeWidth="1.5" strokeDasharray="5 4" />
    {trend.length > 1 && new Set(trend.map(row => row.assessment_year)).size === trend.length && <polyline
      className="text-indigo-600 dark:text-indigo-300" fill="none" stroke="currentColor" strokeWidth="2.5"
      strokeLinejoin="round" points={trend.map(row => `${x(row.assessment_year)},${y(row.assessed_value)}`).join(' ')} />}
    <circle cx={averageX} cy={y(average)} r="4.5" className="text-teal-700 dark:text-teal-300" fill="currentColor">
      <title>Average assessed value · {currency.format(average)} CAD</title>
    </circle>
    {hovered && <g pointerEvents="none" aria-hidden="true" stroke="currentColor" strokeDasharray="2 3">
      <line x1={left} x2={hoverX} y1={hoverY} y2={hoverY} />
      <line x1={hoverX} x2={hoverX} y1={hoverY} y2={bottom} />
    </g>}
    {points.map(row => <g key={`${row.assessment_year}:${row.assessed_value}`} tabIndex={0} role="img"
      aria-label={`${sameAssessment(row) ? currentLabel + ' · ' : ''}${row.assessment_year} · ${currency.format(row.assessed_value)} CAD`}
      onPointerEnter={() => setHovered(row)} onPointerLeave={() => setHovered(null)}
      onFocus={() => setHovered(row)} onBlur={() => setHovered(null)} onClick={() => setHovered(row)}
      className={sameAssessment(row) ? 'text-orange-600 dark:text-orange-300' : 'text-indigo-600 dark:text-indigo-300'}>
      <circle cx={x(row.assessment_year)} cy={y(row.assessed_value)} r="10" fill="transparent" />
      <circle cx={x(row.assessment_year)} cy={y(row.assessed_value)} r={sameAssessment(row) ? 5.5 : 3.5} fill="currentColor" />
    </g>)}
    {hovered && <g pointerEvents="none" transform={`translate(${Math.min(right - 148, Math.max(left, hoverX - 74))}, ${hoverY < top + 30 ? hoverY + 12 : hoverY - 30})`}>
      <rect width="148" height="20" rx="4" className="fill-slate-900 dark:fill-slate-100" />
      <text x="74" y="14" textAnchor="middle" fontSize="11" className="fill-white dark:fill-slate-900">
        {hovered.assessment_year} · {currency.format(hovered.assessed_value)} CAD
      </text>
    </g>}
  </svg>;
}

type HistoryProps = { scope: 'account' | 'neighbourhood'; value: string; showAvailable?: boolean; current?: AnnualAssessment };

function HistoryRecords({ scope, value, showAvailable = false, current }: HistoryProps) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<'graph' | 'list'>('graph');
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
  const records = <table className="mt-2 w-full text-left text-xs">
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
  </table>;
  const source = <a href={data.source_url} target="_blank" rel="noreferrer" className="inline-block text-xs font-semibold text-indigo-700 hover:underline dark:text-indigo-300">
      City historical assessment dataset
    </a>;
  if (!showAvailable) return <div className="mt-2 space-y-2">{records}{source}</div>;

  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => { setView('graph'); dialog.current?.showModal(); }}
      className="inline-flex min-h-9 items-center gap-2 rounded-md border border-slate-200 px-2.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 dark:border-slate-700 dark:text-indigo-300 dark:hover:bg-slate-800">
      <ChartNoAxesColumn aria-hidden="true" className="h-4 w-4" />Assessment history
    </button>
    <dialog ref={dialog} aria-labelledby={heading}
      className="fixed bottom-auto left-1/2 right-auto top-1/2 !m-0 -translate-x-1/2 -translate-y-1/2 max-h-[84dvh] w-[calc(100%_-_1.5rem)] max-w-md overflow-auto rounded-xl border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-slate-950/55 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
      <header className="sticky top-0 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2.5 dark:border-slate-700 dark:bg-slate-900">
        <div>
          <h3 id={heading} className="text-sm font-semibold">Assessment history</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">Municipal assessed values · CAD</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <div role="group" aria-label="Assessment history view" className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            {(['graph', 'list'] as const).map(option => <button key={option} type="button" aria-pressed={view === option}
              onClick={() => setView(option)}
              className="min-h-8 rounded px-2.5 text-xs font-semibold text-slate-600 hover:text-indigo-700 aria-pressed:bg-white aria-pressed:text-indigo-700 aria-pressed:shadow-sm dark:text-slate-300 dark:aria-pressed:bg-slate-700 dark:aria-pressed:text-indigo-200">
              {option === 'graph' ? 'Graph' : 'List'}
            </button>)}
          </div>
          <button type="button" aria-label="Close assessment history" onClick={() => dialog.current?.close()}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      </header>
      <div className="space-y-2 px-4 pb-4 pt-2">
        {data.staged && <p className="text-xs text-slate-500 dark:text-slate-400">Showing saved records from an incomplete import.</p>}
        {view === 'graph' ? <AssessmentTimeline years={data.years} current={current} /> : records}
        {source}
      </div>
    </dialog>
  </>;
}

export default function AssessmentHistory({ scope, value, showAvailable = false, current }: HistoryProps) {
  const [open, setOpen] = useState(false);
  if (showAvailable) return <HistoryRecords key={`${scope}:${value}`} scope={scope} value={value} current={current} showAvailable />;
  return <details className="mt-2 rounded-md border border-slate-200 px-2 py-1.5 dark:border-slate-700"
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-xs font-semibold text-indigo-700 dark:text-indigo-300">Assessment history</summary>
    {open && <HistoryRecords key={`${scope}:${value}`} scope={scope} value={value} />}
  </details>;
}
