import { useId, type ReactNode } from 'react';

export default function MapDataPreview({ title, children, fitParent = false }: { title: string; children: ReactNode; fitParent?: boolean }) {
  const heading = useId();
  return <aside aria-labelledby={heading} className={`min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 ${fitParent ? "xl:flex xl:min-h-0 xl:flex-col xl:[contain:size]" : ""}`}>
    <h3 id={heading} className="shrink-0 border-b border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold dark:border-slate-700 dark:bg-slate-800">{title}</h3>
    <div className={`min-w-0 space-y-4 px-4 py-3 xl:overflow-y-auto ${fitParent ? "xl:min-h-0 xl:flex-1" : "xl:max-h-[520px]"}`}>
      {children}
    </div>
  </aside>;
}
