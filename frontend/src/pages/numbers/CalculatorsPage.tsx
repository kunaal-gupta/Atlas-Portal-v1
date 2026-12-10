import { Calculator, Download, House, Info, Percent, ReceiptText, Ruler, Wallet } from 'lucide-react';
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { CategorySectionContext } from '../../components/shared/CategoryOverview';
import { calculateCommission, calculateMortgage, calculateDownPayment, calculateGST, calculatePricePerSquareFoot, calculateSellerProceeds, mortgageDefaults, commissionDefaults, type CommissionInput, type MortgageInput, type PaymentFrequency, type SellerProceedsInput } from '../../lib/calculators';

const money = (value: number) => new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: 2 }).format(value);
const panel = 'calculator-card min-w-0 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900 sm:p-5';
const inputStyle = 'calculator-input mt-1 h-10 w-full min-w-0 max-w-full rounded-lg border border-slate-200 bg-white px-3 text-sm dark:border-slate-600 dark:bg-slate-800';
const CompactCalculatorContext = createContext(false);

function CalculatorViews({ title, form, children }: { title: string; form: ReactNode; children: ReactNode }) {
  const compact = useContext(CompactCalculatorContext);
  const [view, setView] = useState<'initial' | 'result' | 'edit'>('initial');
  const resultPanel = useRef<HTMLElement>(null);
  const calculateButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (view === 'result') resultPanel.current?.focus();
    if (view === 'edit') calculateButton.current?.focus();
  }, [view]);

  if (!compact) return <>{form}{children}</>;
  return (
    <>
      <div className="min-w-0" hidden={view === 'result'}>
        {form}
        <div className="calculator-result-actions">
          <button ref={calculateButton} type="button" className="calculator-submit" onClick={() => setView('result')}>
            Calculate
          </button>
        </div>
      </div>
      {view === 'result' && (
        <section ref={resultPanel} aria-label={title} tabIndex={-1} className="min-w-0">
          <button type="button" className="mb-2 rounded-lg px-2 py-2 text-sm font-semibold text-indigo-700 dark:text-indigo-300" onClick={() => setView('edit')}>
            Edit inputs
          </button>
          {children}
        </section>
      )}
    </>
  );
}

function NumberField({ label, value, onChange, min = 0, max, step = 'any', hint }: { label: string; value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number | 'any'; hint?: string }) {
  const id = useId();
  return <div className="min-w-0"><label htmlFor={id} className="block text-sm font-medium">{label}</label><input id={id} type="number" inputMode="decimal" min={min} max={max} step={step} value={Number.isFinite(value) ? value : ''} onChange={event => onChange(event.target.valueAsNumber)} aria-describedby={hint ? `${id}-hint` : undefined} className={inputStyle} />{hint && <p id={`${id}-hint`} className="mt-1 text-xs text-slate-500">{hint}</p>}</div>;
}
function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) { return <div className={`flex items-start justify-between gap-4 py-2 text-sm calculator-result-row ${strong ? 'font-semibold' : ''}`}><dt className="min-w-0 flex-1 text-slate-500 dark:text-slate-400">{label}</dt><dd className="min-w-0 text-right tabular-nums [overflow-wrap:anywhere]">{value}</dd></div>; }
function exportSchedule(rows: ReturnType<typeof calculateMortgage>['years']) {
  const text = ['Year,Opening balance,Principal paid,Interest paid,Payments,Closing balance', ...rows.map(row => [row.year, row.opening.toFixed(2), row.principal.toFixed(2), row.interest.toFixed(2), row.payments.toFixed(2), row.closing.toFixed(2)].join(','))].join('\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a'); link.href = url; link.download = 'atlas-mortgage-amortization.csv'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function MortgageCalculator({ compact = false }: { compact?: boolean }) {
  const [input, setInput] = useState<MortgageInput>(mortgageDefaults);
  const set = <K extends keyof MortgageInput>(key: K, value: MortgageInput[K]) => setInput(current => ({ ...current, [key]: value }));
  let result: ReturnType<typeof calculateMortgage> | null = null, error = '';
  try { result = calculateMortgage(input); } catch (reason) { error = reason instanceof Error ? reason.message : 'Review your inputs.'; }
  const field = (key: keyof MortgageInput, label: string, hint?: string) => <NumberField label={label} value={input[key] as number} onChange={value => set(key, value)} hint={hint} />;
  const paymentFields = (
    <div className="calculator-field-grid grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-medium">Payment frequency
        <select aria-label="Payment frequency" value={input.frequency}
          onChange={event => set('frequency', event.target.value as PaymentFrequency)} className={inputStyle}>
          <option value="monthly">Monthly</option>
          <option value="biweekly">Biweekly (26/year)</option>
          <option value="weekly">Weekly (52/year)</option>
          <option value="accelerated-biweekly">Accelerated biweekly</option>
          <option value="accelerated-weekly">Accelerated weekly</option>
        </select>
      </label>
      <label className="text-sm font-medium">Interest compounding
        <select aria-label="Interest compounding" value={input.compounding}
          onChange={event => set('compounding', event.target.value as MortgageInput['compounding'])} className={inputStyle}>
          <option value="semiannual">Semiannual — Canadian fixed-rate model</option>
          <option value="monthly">Monthly compounding</option>
        </select>
      </label>
      {field('extraMonthly', 'Extra payment per month ($)', 'Converted to your selected payment frequency.')}
      {field('insurancePremium', 'Financed mortgage insurance ($)', 'Enter a lender-quoted premium if applicable; not calculated automatically.')}
    </div>
  );
  const longTermResults = result && <>
    <Row label={`Balance after ${input.termYears} years`} value={money(result.termBalance)} />
    <Row label="Principal paid during term" value={money(result.termPrincipal)} />
    <Row label="Interest paid during term" value={money(result.termInterest)} />
    <Row label="Estimated payoff" value={`${result.payoffYears.toFixed(1)} years`} />
    <Row label="Total interest over amortization" value={money(result.totalInterest)} />
    <Row label="Total mortgage payments" value={money(result.totalPayments)} />
  </>;
  const estimateNote = <p className="mt-4 text-xs leading-5 text-slate-500">Estimates assume the same rate for the full amortization, including after the mortgage term. Accelerated payments can shorten repayment. Actual lender rounding, terms, insurance taxes, and prepayment limits may differ.</p>;
  const amortizationSchedule = result && <details className={panel}><summary className="cursor-pointer text-lg font-semibold">Year-by-year amortization schedule ({result.years.length} years)</summary><div className="mt-3 flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-slate-500">Amounts in CAD. Final year may contain fewer payments.</p><button type="button" onClick={() => exportSchedule(result!.years)} className="inline-flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300"><Download className="h-4 w-4" />Download CSV</button></div><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm"><thead className="border-b border-slate-200 text-xs text-slate-500"><tr>{['Year', 'Opening balance', 'Principal', 'Interest', 'Payments', 'Closing balance'].map(label => <th key={label} className="px-2 py-2 font-medium">{label}</th>)}</tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-700">{result.years.map(row => <tr key={row.year}><td className="px-2 py-2">{row.year}</td>{[row.opening, row.principal, row.interest, row.payments, row.closing].map((value, index) => <td key={index} className="whitespace-nowrap px-2 py-2 tabular-nums">{money(value)}</td>)}</tr>)}</tbody></table></div></details>;
  return <div className="space-y-4 calculator-mortgage">
    <div className="calculator-mortgage-columns grid items-start gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
      <CalculatorViews title="Mortgage result" form={
        <div className={panel}>
          <div className="mb-4 flex items-center justify-between gap-2"><h2 className="text-xl font-semibold">Mortgage assumptions</h2><button type="button" onClick={() => setInput(mortgageDefaults)} className="rounded-lg px-2 py-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300">Reset</button></div>
          <fieldset className="min-w-0"><legend className="mb-3 text-sm font-semibold text-indigo-700 dark:text-indigo-300">Purchase & financing</legend><div className="calculator-field-grid grid gap-4 sm:grid-cols-2">{field('price', 'Purchase price ($)')}{field('downPayment', 'Down payment ($)')}<NumberField label="Down payment (%)" value={input.price > 0 ? Math.round(input.downPayment / input.price * 10000) / 100 : 0} onChange={value => set('downPayment', input.price * value / 100)} max={100} />{field('rate', 'Annual interest rate (%)')}<NumberField label="Amortization (years)" value={input.amortizationYears} min={1} max={50} onChange={value => set('amortizationYears', value)} /><NumberField label="Mortgage term (years)" value={input.termYears} min={1 / 12} max={input.amortizationYears} onChange={value => set('termYears', value)} /></div></fieldset>
          {compact
            ? <details className="calculator-disclosure"><summary>Payment options</summary>{paymentFields}</details>
            :         <fieldset className="min-w-0 mt-5 border-t border-slate-100 pt-4 dark:border-slate-700"><legend className="text-sm font-semibold text-indigo-700 dark:text-indigo-300">Payment options</legend>{paymentFields}</fieldset>}
          <details className="mt-5 border-t border-slate-100 pt-4 dark:border-slate-700 calculator-ownership" open={!compact}><summary className="cursor-pointer text-sm font-semibold">Ownership costs</summary><div className="mt-3 grid gap-4 sm:grid-cols-2">{field('propertyTaxAnnual', 'Annual property tax ($)')}{field('homeInsuranceAnnual', 'Annual home insurance ($)')}{field('condoMonthly', 'Monthly condo fees ($)')}{field('utilitiesMonthly', 'Monthly utilities ($)')}</div></details>
        </div>
      }>
        <section aria-labelledby="mortgage-result-heading" className={`${panel} lg:sticky lg:top-40`}>
          <h2 id="mortgage-result-heading" className="text-xl font-semibold">Your mortgage estimate</h2>
          {error ? <p role="alert" className="mt-4 rounded-lg border border-slate-300 p-3 text-sm">{error}</p> : result && <>
            <div className="calculator-payment my-4 rounded-lg bg-indigo-50 p-4 dark:bg-indigo-950"><p className="text-xs font-medium text-indigo-700 dark:text-indigo-300">{input.frequency.replaceAll('-', ' ')} mortgage payment</p><p data-mortgage-payment className="mt-1 text-3xl font-bold tracking-tight [overflow-wrap:anywhere]">{money(result.scheduledPayment)}</p><p className="mt-1 text-xs text-slate-500">Includes {money(result.extraPayment)} extra per payment.</p></div>
            <dl className="divide-y divide-slate-100 dark:divide-slate-700"><Row label="Mortgage principal" value={money(result.principal)} /><Row label="Average monthly mortgage" value={money(result.monthlyMortgage)} /><Row label="Other monthly ownership costs" value={money(result.monthlyCosts)} /><Row label="Estimated monthly total" value={money(result.monthlyTotal)} strong />{!compact && longTermResults}</dl>
            {compact ? (
              <details className="calculator-disclosure">
                <summary>Term and payoff details</summary>
                <dl>{longTermResults}</dl>
                {estimateNote}
              </details>
            ) : estimateNote}
          </>}
        </section>
        {compact && amortizationSchedule}
      </CalculatorViews>
    </div>
    {!compact && amortizationSchedule}
  </div>;
}
function CommissionCalculator() {
  const [input, setInput] = useState<CommissionInput>(commissionDefaults);
  const set = <K extends keyof CommissionInput>(key: K, value: CommissionInput[K]) => setInput(current => ({ ...current, [key]: value }));
  let result: ReturnType<typeof calculateCommission> | null = null, error = '';
  try { result = calculateCommission(input); } catch (reason) { error = reason instanceof Error ? reason.message : 'Review your inputs.'; }
  const field = (key: keyof CommissionInput, label: string) => <NumberField label={label} value={input[key] as number} onChange={value => set(key, value)} />;
  return <div className="calculator-form-layout grid items-start gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
    <CalculatorViews title="Commission result" form={
      <div className={panel}><div className="mb-4 flex items-center justify-between gap-2"><h2 className="text-xl font-semibold">Commission assumptions</h2><button type="button" onClick={() => setInput(commissionDefaults)} className="rounded-lg px-2 py-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300">Reset</button></div>
        <p className="mb-4 text-xs leading-5 text-slate-500">Rates below are editable examples, not prescribed brokerage fees. Total commission covers both sides of the transaction.</p>
        <div className="grid gap-4 sm:grid-cols-2">{field('salePrice', 'Sale price ($)')}<label className="text-sm font-medium">Commission structure<select aria-label="Commission structure" value={input.mode} onChange={event => set('mode', event.target.value as CommissionInput['mode'])} className={inputStyle}><option value="tiered">Tiered percentage</option><option value="flat">Flat percentage</option></select></label>{input.mode === 'flat' ? field('flatRate', 'Total commission (%)') : <>{field('threshold', 'First-tier price threshold ($)')}{field('firstRate', 'Rate on first tier (%)')}{field('remainingRate', 'Rate on remaining price (%)')}</>}{field('taxRate', 'GST / HST on commission (%)')}{field('listingShare', 'Listing side share (%)')}<label className="text-sm font-medium">Agent side<select aria-label="Agent side" value={input.agentSide} onChange={event => set('agentSide', event.target.value as CommissionInput['agentSide'])} className={inputStyle}><option value="listing">Listing agent</option><option value="buyer">Buyer agent</option></select></label></div>
        <fieldset className="min-w-0 mt-5 border-t border-slate-100 pt-4 dark:border-slate-700"><legend className="text-sm font-semibold text-indigo-700 dark:text-indigo-300">Agent & brokerage split</legend><p className="mb-3 text-xs text-slate-500">Referral is deducted from your side first, then the agent/brokerage split is applied. Fixed fees and expenses follow.</p><div className="grid gap-4 sm:grid-cols-2">{field('agentShare', 'Agent share after referral (%)')}{field('referralRate', 'Referral on selected side (%)')}{field('brokerageFee', 'Additional brokerage fee ($)')}{field('agentExpenses', 'Agent expenses ($)')}</div></fieldset>
        <fieldset className="min-w-0 mt-5 border-t border-slate-100 pt-4 dark:border-slate-700"><legend className="mb-3 text-sm font-semibold text-indigo-700 dark:text-indigo-300">Seller proceeds</legend><div className="grid gap-4 sm:grid-cols-2">{field('mortgagePayoff', 'Mortgage payoff ($)')}{field('closingCosts', 'Other seller closing costs ($)')}</div></fieldset>
      </div>
    }>
      <section aria-labelledby="commission-result-heading" className={`${panel} lg:sticky lg:top-40`}><h2 id="commission-result-heading" className="text-xl font-semibold">Commission breakdown</h2>{error ? <p role="alert" className="mt-4 rounded-lg border border-slate-300 p-3 text-sm">{error}</p> : result && <>
        <div className="my-4 rounded-lg bg-indigo-50 p-4 dark:bg-indigo-950"><p className="text-xs font-medium text-indigo-700 dark:text-indigo-300">Total commission before GST / HST</p><p data-total-commission className="mt-1 text-3xl font-bold tracking-tight [overflow-wrap:anywhere]">{money(result.commission)}</p><p className="mt-1 text-xs text-slate-500">Effective commission rate: {result.effectiveRate.toFixed(2)}%</p></div>
        <dl className="divide-y divide-slate-100 dark:divide-slate-700">{input.mode === 'tiered' && <><Row label="First-tier commission" value={money(result.firstTier)} /><Row label="Remaining-tier commission" value={money(result.remainingTier)} /></>}<Row label="GST / HST on commission" value={money(result.tax)} /><Row label="Seller commission cost incl. tax" value={money(result.sellerCommissionCost)} strong /><Row label="Listing side before tax" value={money(result.listingGross)} /><Row label="Buyer side before tax" value={money(result.buyerGross)} /><Row label="Referral from selected side" value={money(result.referral)} /><Row label="Brokerage percentage share" value={money(result.brokerageShare)} /><Row label="Agent share before fixed costs" value={money(result.agentGross)} /><Row label="Additional fees & agent expenses" value={money(input.brokerageFee + input.agentExpenses)} /><Row label="Agent net before income tax" value={money(result.agentNet)} strong /><Row label="Estimated seller net proceeds" value={money(result.sellerNet)} strong /></dl>
        {(result.agentNet < 0 || result.sellerNet < 0) && <p role="status" className="mt-3 rounded-lg border border-slate-300 p-3 text-sm">The entered costs exceed proceeds for at least one party. Review the negative balance.</p>}
        <p className="mt-4 text-xs leading-5 text-slate-500">GST / HST is shown separately from agent earnings. Income tax, input tax credits, taxes on additional fees, lender penalties, and unentered closing costs are excluded. Confirm the fee agreement and applicable tax treatment.</p>
      </>}</section>
    </CalculatorViews>
  </div>;
}
type Estimate = { result: string; rows?: { label: string; value: string }[]; note?: string };

function EstimatePanel({ title, label, calculate, children }: {
  title: string;
  label: string;
  calculate: () => Estimate;
  children: ReactNode;
}) {
  let estimate: Estimate | undefined;
  let error = '';
  try { estimate = calculate(); }
  catch (reason) { error = reason instanceof Error ? reason.message : 'Review your inputs.'; }

  return (
    <div className="calculator-form-layout grid items-start gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
      <CalculatorViews title={label} form={
        <section className={panel}>
          <h2 className="mb-4 text-xl font-semibold">{title}</h2>
          <div className="grid gap-4 sm:grid-cols-2">{children}</div>
        </section>
      }>
        <section aria-label={label} className={panel}>
          {error ? <p role="alert" className="text-sm">{error}</p> : estimate && <>
            <div className="rounded-lg bg-indigo-50 p-4 dark:bg-indigo-950">
              <h2 className="text-sm font-semibold text-indigo-800 dark:text-indigo-200">{label}</h2>
              <p className="mt-1 text-3xl font-bold tabular-nums [overflow-wrap:anywhere]">{estimate.result}</p>
            </div>
            {estimate.rows && <dl className="mt-3 divide-y divide-slate-100 dark:divide-slate-700">
              {estimate.rows.map(row => <Row key={row.label} {...row} />)}
            </dl>}
            {estimate.note && <p className="mt-3 text-xs leading-5 text-slate-600 dark:text-slate-300">{estimate.note}</p>}
          </>}
        </section>
      </CalculatorViews>
    </div>
  );
}

const sellerFields: { name: keyof SellerProceedsInput; label: string }[] = [
  { name: 'salePrice', label: 'Sale price ($)' },
  { name: 'commission', label: 'Total commission before tax ($)' },
  { name: 'taxRate', label: 'GST / HST on commission (%)' },
  { name: 'mortgagePayoff', label: 'Mortgage payout ($)' },
  { name: 'legalFees', label: 'Legal and discharge fees ($)' },
  { name: 'otherCosts', label: 'Other seller costs ($)' },
];

function SellerCalculator() {
  const [values, setValues] = useState<SellerProceedsInput>({
    salePrice: 500000, commission: 19000, taxRate: 5, mortgagePayoff: 300000, legalFees: 1500, otherCosts: 500,
  });
  return <EstimatePanel title="Seller costs" label="Estimated seller net proceeds" calculate={() => {
    const result = calculateSellerProceeds(values);
    return {
      result: money(result.net),
      rows: [
        { label: 'GST / HST on commission', value: money(result.commissionTax) },
        { label: 'Total deductions', value: money(result.deductions) },
      ],
      note: result.net < 0 ? 'Estimated deductions exceed the sale price. Confirm the cash shortfall with the seller’s lawyer.'
        : 'Include lender penalties, adjustments, and any other amounts payable at closing in your cost estimates.',
    };
  }}>
    {sellerFields.map(({ name, label }) => <NumberField key={name} label={label} value={values[name]}
      onChange={value => setValues(current => ({ ...current, [name]: value }))} />)}
  </EstimatePanel>;
}

function GSTCalculator() {
  const [price, setPrice] = useState(500000);
  const [rate, setRate] = useState(5);
  const [included, setIncluded] = useState(false);
  return <EstimatePanel title="GST assumptions" label="Estimated GST" calculate={() => {
    const result = calculateGST(price, rate, included);
    return {
      result: money(result.tax),
      rows: [{ label: 'Price before GST', value: money(result.beforeTax) }, { label: 'Price including GST', value: money(result.total) }],
      note: 'The default rate is Alberta’s 5% GST. Use this for a taxable price. Confirm whether GST applies and whether the builder’s quote includes any rebates or adjustments.',
    };
  }}>
    <NumberField label="Quoted price ($)" value={price} onChange={setPrice} />
    <NumberField label="GST rate (%)" value={rate} onChange={setRate} max={100} />
    <label className="text-sm font-medium sm:col-span-2">Price basis
      <select value={included ? 'included' : 'excluded'} onChange={event => setIncluded(event.target.value === 'included')} className={inputStyle}>
        <option value="excluded">GST is extra</option><option value="included">GST is already included</option>
      </select>
    </label>
  </EstimatePanel>;
}

function SquareFootCalculator() {
  const [price, setPrice] = useState(500000);
  const [area, setArea] = useState(1800);
  return <EstimatePanel title="Property comparison" label="Price per square foot" calculate={() => ({
    result: `${money(calculatePricePerSquareFoot(price, area))} / sq. ft.`,
    note: 'To compare properties, use floor areas measured on the same basis and prices with the same tax treatment.',
  })}>
    <NumberField label="Property price ($)" value={price} onChange={setPrice} />
    <NumberField label="Floor area (sq. ft.)" value={area} onChange={setArea} min={0.01} />
  </EstimatePanel>;
}

function DownPaymentCalculator() {
  const [price, setPrice] = useState(500000);
  const [percent, setPercent] = useState(10);
  return <EstimatePanel title="Purchase assumptions" label="Estimated minimum down payment" calculate={() => {
    const result = calculateDownPayment(price, percent);
    return {
      result: money(result.minimum),
      rows: [
        { label: 'Planned down payment', value: money(result.planned) },
        ...(result.shortfall > 0.005 ? [{ label: 'Additional down payment needed', value: money(result.shortfall) }] : []),
        { label: 'Mortgage at planned down payment, before insurance', value: money(result.baseMortgage) },
      ],
      note: 'The Canadian minimum is 5% on the first $500,000 and 10% on the remainder below $1.5 million. At $1.5 million or above, the estimate uses 20%. Lenders may require more.',
    };
  }}>
    <NumberField label="Purchase price ($)" value={price} onChange={setPrice} />
    <NumberField label="Planned down payment (%)" value={percent} onChange={setPercent} max={100} />
  </EstimatePanel>;
}

const calculatorTabs = [
  { id: 'mortgage', label: 'Mortgage', icon: Calculator, View: MortgageCalculator },
  { id: 'commission', label: 'Commission', icon: Wallet, View: CommissionCalculator },
  { id: 'seller-net-proceeds', label: 'Seller net proceeds', icon: ReceiptText, View: SellerCalculator },
  { id: 'gst', label: 'GST estimate', icon: Percent, View: GSTCalculator },
  { id: 'price-per-square-foot', label: 'Price per sq. ft.', icon: Ruler, View: SquareFootCalculator },
  { id: 'down-payment', label: 'Down payment', icon: House, View: DownPaymentCalculator },
] as const;

export default function CalculatorsPage({ compact = false }: { compact?: boolean }) {
  const embedded = useContext(CategorySectionContext);
  const Heading = embedded || compact ? 'h2' : 'h1';
  const [selected, setSelected] = useState(() => {
    const requested = new URLSearchParams(window.location.search).get('calculator');
    const index = calculatorTabs.findIndex(item => item.id === requested);
    return index < 0 ? 0 : index;
  });
  const id = useId();
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);

  return (
    <section aria-labelledby={`${id}-heading`} className={compact ? 'home-panel calculator-embed mt-4 min-w-0' : 'mx-auto max-w-[1400px] px-5 py-6 lg:px-10'}>
      <header className={compact ? 'calculator-embed-heading' : 'mb-5'}>
        <Heading id={`${id}-heading`} className={compact ? 'home-section-title' : `${embedded ? 'text-2xl' : 'text-3xl'} font-bold tracking-tight`}>Real estate calculators</Heading>
        {!compact && <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Compare purchase, financing, and selling costs. Calculations run in your browser.</p>}
      </header>
      <div role="tablist" aria-label="Calculator type" className="mb-5 flex flex-wrap gap-2" onKeyDown={event => {
        const count = calculatorTabs.length;
        let next: number;
        if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = count - 1;
        else if (event.key === 'ArrowRight') next = (selected + 1) % count;
        else if (event.key === 'ArrowLeft') next = (selected + count - 1) % count;
        else return;
        event.preventDefault();
        setSelected(next);
        tabs.current[next]?.focus();
      }}>
        {calculatorTabs.map(({ id: name, label, icon: Icon }, index) => (
          <button key={name} ref={element => { tabs.current[index] = element; }} type="button"
            id={`${id}-${name}-tab`} role="tab" aria-selected={selected === index}
            aria-controls={`${id}-${name}-panel`} tabIndex={selected === index ? 0 : -1}
            onClick={() => setSelected(index)}
            className={`inline-flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${selected === index ? 'bg-indigo-600 text-white' : 'border border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'}`}>
            <Icon aria-hidden="true" className="h-4 w-4" />{label}
          </button>
        ))}
      </div>
      <CompactCalculatorContext.Provider value={compact}>
      {calculatorTabs.map(({ id: name, View }, index) => (
        <div key={name} role="tabpanel" id={`${id}-${name}-panel`} aria-labelledby={`${id}-${name}-tab`} hidden={selected !== index}>
          <View compact={compact} />
        </div>
      ))}
      </CompactCalculatorContext.Provider>
      <p className="mt-5 flex items-start gap-2 text-xs leading-5 text-slate-500">
        <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />Planning estimates in Canadian dollars. Confirm actual rates, fees, and eligibility with the appropriate provider.
      </p>
    </section>
  );
}
