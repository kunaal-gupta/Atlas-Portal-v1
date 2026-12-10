import { Calculator, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import CalculatorsPage from '../pages/numbers/CalculatorsPage';

export default function HomeCalculator() {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const [drawerState, setDrawerState] = useState<'unopened' | 'open' | 'closed'>('unopened');
  const open = () => {
    dialog.current?.showModal();
    setDrawerState('open');
  };

  useEffect(() => {
    if (drawerState !== 'open') return;
    const root = document.documentElement;
    root.classList.add('calculator-drawer-open');
    return () => root.classList.remove('calculator-drawer-open');
  }, [drawerState]);

  return (
    <section className="home-panel home-calculator-preview mt-4 min-w-0" aria-labelledby={heading}>
      <div className="home-calculator-preview-heading">
        <span className="home-calculator-preview-icon"><Calculator size={22} aria-hidden="true" /></span>
        <div>
          <h2 id={heading} className="home-section-title">Real estate calculators</h2>
          <p>Mortgage payments, commissions, and closing costs.</p>
        </div>
      </div>
      <button type="button" aria-haspopup="dialog" className="home-calculator-open" onClick={open}>Calculate</button>
      <dialog ref={dialog} className="home-calculator-drawer" aria-labelledby={`${heading}-drawer`}
        onClose={() => setDrawerState('closed')}>
        <header className="home-calculator-drawer-header">
          <span id={`${heading}-drawer`}>Real estate calculators</span>
          <button type="button" aria-label="Close calculator" onClick={() => dialog.current?.close()}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        {drawerState !== 'unopened' && <CalculatorsPage compact />}
      </dialog>
    </section>
  );
}
