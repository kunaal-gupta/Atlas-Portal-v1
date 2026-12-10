import { Building2, CircleCheck, Hourglass } from 'lucide-react';
import { reportingLabel } from '../lib/reporting';
import { CompanyReportingProvider, useCompanyReporting } from './CompanyReporting';

const metrics = [
  { key: 'activeListings', label: 'Active listings', tone: 'sage', Icon: Building2 },
  { key: 'pendingTransactions', label: 'Pending transactions', tone: 'sand', Icon: Hourglass },
  { key: 'closedThisMonth', label: 'Closed this month', tone: 'plum', Icon: CircleCheck },
] as const;

function TransactionMetrics() {
  const { numbers, status } = useCompanyReporting();
  const unavailable = status.mode === 'loading' || status.mode === 'demo';
  return (
    <section id="numbers" aria-labelledby="workspace-metrics-title" className="lg:flex lg:items-center lg:gap-4">
      <div className="mb-2 shrink-0 lg:mb-0">
        <h2 id="workspace-metrics-title" className="home-section-title">Transaction activity</h2>
        <p role="status" className="mt-1 text-xs text-slate-600 dark:text-slate-300">
          {status.mode === 'demo' ? 'Reporting unavailable' : reportingLabel(status)}
        </p>
      </div>
      <dl className="activity-metrics">
        {metrics.map(({ key, label, tone, Icon }) => (
          <div key={key} className="activity-metric" data-tone={tone}>
            <dt className="flex items-center justify-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
              <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />{label}
            </dt>
            <dd className="text-2xl font-semibold leading-tight tabular-nums text-slate-950 dark:text-white">
              {unavailable ? '—' : numbers[key].toLocaleString()}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export default function WelcomeMetrics() {
  return <CompanyReportingProvider><TransactionMetrics /></CompanyReportingProvider>;
}
