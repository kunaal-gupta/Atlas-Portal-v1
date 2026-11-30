import { useId, type ReactNode } from 'react';

export default function MapDataPreview({ title, children }: { title: string; children: ReactNode }) {
  const heading = useId();
  return <aside aria-labelledby={heading} className="min-w-0 rounded-lg border border-slate-200 dark:border-slate-700">
    <h3 id={heading} className="border-b border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold dark:border-slate-700 dark:bg-slate-800">{title}</h3>
    <div className="min-w-0 space-y-4 px-4 py-3 xl:max-h-[520px] xl:overflow-y-auto">
      {children}
    </div>
  </aside>;
}
