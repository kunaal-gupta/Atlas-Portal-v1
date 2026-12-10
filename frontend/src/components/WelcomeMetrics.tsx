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
    <section id="numbers" aria-labelledby="workspace-metrics-title" className="transaction-activity">
      <div>
        <h2 id="workspace-metrics-title" className="home-section-title">Transaction activity</h2>
        <p role="status" className="text-xs text-slate-600 dark:text-slate-300">
          {status.mode === 'demo' ? 'Reporting unavailable' : reportingLabel(status)}
        </p>
      </div>
      <dl className="activity-metrics">
        {metrics.map(({ key, label, tone, Icon }) => (
          <div key={key} className="activity-metric" data-tone={tone}>
            <dt className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              <Icon aria-hidden="true" />{label}
            </dt>
            <dd className="font-semibold tabular-nums text-slate-950 dark:text-white">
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
