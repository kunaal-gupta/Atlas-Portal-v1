import { ChevronRight, FilePlus2, FileText, Folder, FolderPlus, LayoutGrid, List, Search } from 'lucide-react';
import { useContext, useMemo, useRef, useState } from 'react';
import type { DocumentItem } from '../../types';
import { usePortalUser } from '../auth/AuthContext';
import EmptyState from './EmptyState';
import { CategorySectionContext } from './CategoryOverview';
import ResourceCard, { FileActions, formatModifiedDate, getFileType, isImageFile } from './ResourceCard';

interface FolderNode { name: string; files: DocumentItem[]; folders: Map<number, FolderNode> }
type View = 'grid' | 'list';
type SortOption = 'title-asc' | 'title-desc' | 'newest' | 'oldest';
function buildTree(documents: DocumentItem[]) {
  const root: FolderNode = { name: 'All files', files: [], folders: new Map() };
  documents.forEach(document => {
    let node = root;
    document.folder_ancestors.forEach(folder => {
      if (!node.folders.has(folder.id)) node.folders.set(folder.id, { name: folder.name, files: [], folders: new Map() });
      node = node.folders.get(folder.id)!;
    });
    node.files.push(document);
  });
  return root;
}
function countFiles(node: FolderNode): number { return node.files.length + [...node.folders.values()].reduce((sum, child) => sum + countFiles(child), 0); }

function Files({ files, view }: { files: DocumentItem[]; view: View }) {
  if (!files.length) return null;
  if (view === 'grid') return <div className="grid min-w-0 grid-cols-1 gap-3 py-2 md:grid-cols-2 xl:grid-cols-3">{files.map(file => <ResourceCard key={file.id} id={file.id} title={file.title} href={file.url} updatedDate={file.updated_date} />)}</div>;
  return <div className="divide-y divide-slate-100 dark:divide-slate-800">{files.map(file => <div key={file.id} data-file-row className="flex min-w-0 items-center gap-3 py-3">
    <FileText className="h-5 w-5 shrink-0 text-indigo-600" />
    <a href={file.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 hover:text-indigo-700"><span title={file.title} className="block truncate text-sm font-medium">{file.title}</span><span className="block text-xs text-slate-500">{getFileType(file.url)}<span className="sm:hidden"> · {formatModifiedDate(file.updated_date)}</span></span></a>
    <span className="hidden shrink-0 text-xs text-slate-500 sm:block">{formatModifiedDate(file.updated_date)}</span><FileActions id={file.id} title={file.title} href={file.url} />
  </div>)}</div>;
}
export default function DocumentLibrary({ documents }: { documents: DocumentItem[] }) {
  const user = usePortalUser();
  const Heading = useContext(CategorySectionContext) ? 'h3' : 'h2';
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortOption>('title-asc');
  const [view, setView] = useState<View>(() => documents.length > 0 && documents.every(file => isImageFile(file.url)) ? 'grid' : 'list');
  const [path, setPath] = useState<number[]>([]);
  const currentCrumb = useRef<HTMLSpanElement>(null);
  const tree = useMemo(() => buildTree([...documents].sort((a, b) => {
    if (sort === 'title-asc') return a.title.localeCompare(b.title);
    if (sort === 'title-desc') return b.title.localeCompare(a.title);
    return (new Date(a.updated_date).getTime() - new Date(b.updated_date).getTime()) * (sort === 'oldest' ? 1 : -1);
  })), [documents, sort]);

  let current = tree;
  const crumbs: { id: number; name: string }[] = [];
  for (const id of path) {
    const folder = current.folders.get(id);
    if (!folder) break;
    current = folder;
    crumbs.push({ id, name: folder.name });
  }

  const folderId = crumbs.at(-1)?.id;
  const term = query.trim().toLowerCase();
  const matches = documents.filter(file =>
    (folderId === undefined || file.folder_ancestors.some(folder => folder.id === folderId))
    && `${file.title} ${file.folder_path.join(' ')}`.toLowerCase().includes(term));
  const fileIds = new Set(matches.map(file => file.id));
  const folderIds = new Set(matches.flatMap(file => file.folder_ancestors.map(folder => folder.id)));
  const folders = [...current.folders.entries()]
    .filter(([id]) => folderIds.has(id))
    .sort(([, a], [, b]) => a.name.localeCompare(b.name) * (sort === 'title-desc' ? -1 : 1));
  const files = current.files.filter(file => fileIds.has(file.id));

  const openPath = (next: number[]) => {
    setPath(next);
    requestAnimationFrame(() => currentCrumb.current?.focus());
  };
  const adminFileUrl = folderId === undefined ? '/admin/content/document/add/' : `/admin/content/document/add/?folder=${folderId}`;
  const adminFolderUrl = folderId === undefined ? '/admin/content/documentfolder/add/' : `/admin/content/documentfolder/add/?parent=${folderId}`;

  return <div className="min-w-0">
    <div className="mb-2 flex flex-wrap items-start justify-between gap-3">
      <div>
        <Heading className="text-xl font-semibold">Resource library</Heading>
        <p className="mt-1 text-xs text-slate-500">{matches.length} of {countFiles(current)} files</p>
      </div>
      <div className="ml-auto flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto" role="group" aria-label="File controls">
        <label className="relative w-full min-w-0 sm:w-56 xl:w-64"><Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><input aria-label="Filter files and folders" value={query} onChange={event => setQuery(event.target.value)} placeholder="Filter files and folders" className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-sm dark:border-slate-700 dark:bg-slate-900" /></label>
        <select aria-label="Sort documents" value={sort} onChange={event => setSort(event.target.value as SortOption)} className="h-8 min-w-0 rounded-lg border border-slate-200 bg-white px-2 text-sm dark:border-slate-700 dark:bg-slate-900"><option value="title-asc">Name A–Z</option><option value="title-desc">Name Z–A</option><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select>
        <div className="flex gap-1">{(['list', 'grid'] as const).map(mode => <button key={mode} type="button" aria-label={`${mode === 'list' ? 'List' : 'Grid'} view`} aria-pressed={view === mode} onClick={() => setView(mode)} className={`grid h-8 w-8 place-items-center rounded-lg ${view === mode ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950' : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'}`}>{mode === 'list' ? <List className="h-4 w-4" /> : <LayoutGrid className="h-4 w-4" />}</button>)}</div>
        {user?.is_superuser && <><a href={adminFileUrl} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-indigo-700"><FilePlus2 className="h-4 w-4" />Add file</a><a href={adminFolderUrl} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-indigo-700"><FolderPlus className="h-4 w-4" />Add folder</a></>}
      </div>
    </div>
    <nav aria-label="Current folder" className="mb-2 flex flex-wrap items-center gap-1 text-sm">
      {crumbs.length > 0 && <button type="button" onClick={() => openPath([])}
        className="rounded-md px-2 py-1 font-semibold text-indigo-700 hover:underline dark:text-indigo-300">All files</button>}
      {crumbs.map(({ id, name }, index) => (
        <span key={id} className="inline-flex min-w-0 items-center gap-1">
          <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" />
          {index < crumbs.length - 1
            ? <button type="button" className="break-words rounded-md px-2 py-1 text-indigo-700 hover:underline dark:text-indigo-300"
                onClick={() => openPath(crumbs.slice(0, index + 1).map(crumb => crumb.id))}>{name}</button>
            : <span ref={currentCrumb} tabIndex={-1} aria-current="location" className="break-words px-2 py-1 font-semibold">{name}</span>}
        </span>
      ))}
      {!crumbs.length && <span ref={currentCrumb} tabIndex={-1} aria-current="location" className="px-2 py-1 font-semibold">All files</span>}
    </nav>
    {!folders.length && !files.length
      ? (term ? <EmptyState title="No matching files" message="Try a different filter." /> : null)
      : <div className="min-w-0 border-t border-slate-200 dark:border-slate-700">
        {folders.map(([id, folder]) => <div key={id} className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800">
          <button type="button" onClick={() => openPath([...crumbs.map(crumb => crumb.id), id])}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-sm font-semibold hover:bg-slate-50 hover:text-indigo-700 dark:hover:bg-slate-800 dark:hover:text-indigo-300">
            <Folder aria-hidden="true" className="h-5 w-5 shrink-0 text-indigo-600 dark:text-indigo-300" />
            <span className="min-w-0 flex-1 truncate">{folder.name}</span>
            <span className="shrink-0 text-xs font-normal text-slate-500">{countFiles(folder)} files</span>
            <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" />
          </button>
          {user?.is_superuser && <a href={`/admin/content/document/add/?folder=${id}`} aria-label={`Add file to ${folder.name}`}
            className="rounded-lg p-2 text-slate-500 hover:bg-indigo-50 dark:hover:bg-slate-800"><FilePlus2 className="h-4 w-4" /></a>}
        </div>)}
        <Files files={files} view={view} />
      </div>}
  </div>;
}
