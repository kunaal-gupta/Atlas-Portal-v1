import { BarChart3, ChevronDown, FolderOpen, GraduationCap, MapPin, Megaphone, Menu, ShieldCheck, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cityIntelligencePath } from '../../lib/cityIntelligenceRoute';

export interface NavigationGroup { name: string; links: { name: string; path: string }[] }

export const categoryPath = (group: NavigationGroup) => `/${group.links[0].path.split('/')[1]}/`;

const categoryIcons = {
  'The Numbers': BarChart3,
  Training: GraduationCap,
  Resources: FolderOpen,
  Marketing: Megaphone,
  Neighbourhoods: MapPin,
  Compliance: ShieldCheck,
};

export default function Sidebar({ groups }: { groups: NavigationGroup[] }) {
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const desktop = useRef<HTMLElement>(null);
  const mobile = useRef<HTMLElement>(null);
  const mobileToggle = useRef<HTMLButtonElement>(null);
  const pathname = window.location.pathname;
  const path = pathname.startsWith(cityIntelligencePath) ? cityIntelligencePath : pathname;
  const activeGroup = groups.find(group => categoryPath(group) === path || group.links.some(link => link.path === path));

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (!desktop.current?.contains(event.target as Node)) setOpenGroup(null);
      if (!mobile.current?.contains(event.target as Node)) setMobileOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  if (!groups.length) return null;

  const mobileLinkStyle = (selected: boolean) => `block rounded-xl px-3 py-3 text-sm ${selected
    ? 'bg-indigo-50 font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-200'
    : 'font-medium text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-700'}`;

  return <>
    <nav ref={desktop} className="portal-desktop-nav" aria-label="Resource categories"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpenGroup(null); }}
      onPointerLeave={event => {
        if (event.pointerType === 'mouse' && !event.currentTarget.contains(document.activeElement)) setOpenGroup(null);
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape' || !openGroup) return;
        desktop.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();
        setOpenGroup(null);
      }}>
      {groups.map((group, index) => {
        const Icon = categoryIcons[group.name as keyof typeof categoryIcons] || FolderOpen;
        const expanded = openGroup === group.name;
        const overview = categoryPath(group);
        const submenuId = `portal-category-${index}`;
        return <div key={group.name} className="portal-rail-group">
          <div className="portal-rail-row" data-active={activeGroup === group} data-expanded={expanded}
            onPointerEnter={event => {
              if (event.pointerType === 'mouse' && !document.activeElement?.closest('.portal-rail-links')) {
                setOpenGroup(group.name);
              }
            }}>
            <a href={overview} aria-current={path === overview ? 'page' : undefined}
              onFocus={() => setOpenGroup(group.name)}>
              <span className="portal-rail-icon-tile"><Icon aria-hidden="true" className="portal-rail-icon" /></span>
              <span className="portal-rail-label">{group.name}</span>
            </a>
            <button type="button" className="portal-rail-toggle" aria-label={`Toggle ${group.name} pages`}
              aria-expanded={expanded} aria-controls={expanded ? submenuId : undefined}
              onClick={() => setOpenGroup(expanded ? null : group.name)}>
              <ChevronDown aria-hidden="true" size={15} />
            </button>
          </div>
          {expanded && <div className="portal-rail-links" id={submenuId}>
            {group.links.map(link => <a key={link.path} href={link.path}
              aria-current={path === link.path ? 'page' : undefined}>{link.name}</a>)}
          </div>}
        </div>;
      })}
    </nav>
    <nav ref={mobile} className="portal-mobile-nav sticky top-16 z-30 border-b border-white/10 bg-[#252a2c] px-4 pb-1.5"
      aria-label="Resource categories" onKeyDown={event => {
        if (event.key === 'Escape' && mobileOpen) {
          setMobileOpen(false);
          mobileToggle.current?.focus();
        }
      }}>
      <button ref={mobileToggle} type="button" aria-expanded={mobileOpen}
        aria-controls={mobileOpen ? 'portal-mobile-navigation' : undefined}
        onClick={() => setMobileOpen(!mobileOpen)}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg bg-white/5 px-3 text-sm font-semibold text-slate-200">
        <span className="flex items-center gap-2"><Menu aria-hidden="true" size={16} />{activeGroup?.name || 'Browse portal'}</span>
        {mobileOpen ? <X aria-hidden="true" size={16} /> : <ChevronDown aria-hidden="true" size={16} />}
      </button>
      {mobileOpen && <div id="portal-mobile-navigation" className="absolute left-4 right-4 top-full max-h-[65dvh] overflow-y-auto overscroll-contain rounded-2xl border border-slate-100 bg-white p-3 shadow-lg dark:border-slate-700 dark:bg-slate-900">
        {groups.map(group => <section key={group.name} className="mb-3 last:mb-0">
          <h2><a href={categoryPath(group)} aria-current={path === categoryPath(group) ? 'page' : undefined}
            className="block rounded-xl px-3 py-3 text-sm font-bold text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300">{group.name} overview</a></h2>
          {group.links.map(link => <a key={link.path} href={link.path} aria-current={path === link.path ? 'page' : undefined}
            className={mobileLinkStyle(path === link.path)}>{link.name}</a>)}
        </section>)}
      </div>}
    </nav>
  </>;
}
