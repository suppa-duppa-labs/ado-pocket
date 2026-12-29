import {
  BeakerIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CommentIcon,
  DiffAddedIcon,
  DiffModifiedIcon,
  DiffRemovedIcon,
  DiffRenamedIcon,
  FileAddedIcon,
  FileDiffIcon,
  FileDirectoryFillIcon,
  FileDirectoryIcon,
  FileIcon,
  FileMovedIcon,
  FileRemovedIcon,
  GearIcon,
  SearchIcon,
} from '@primer/octicons-react';
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { ChangedFile, FileStatus, LineTotal, PrDetail, Side } from '../../../shared/types';
import { type FileSet, useFiles, useSetViewed } from '../api';
import { plural, splitPath } from '../format';
import { setPrefs, usePrefs } from '../prefs';
import { type Compare, everything, type Navigation, paths, useRoute } from '../router';
import { useSpace } from '../space';
import { useKeptPlace } from '../turning';
import { BeakerSlashIcon } from '../ui/BeakerSlashIcon';
import { Bones, Checkbox, Failure, LineCounts } from '../ui/bits';
import { usePhone } from '../ui/hooks';
import { Menu, type MenuItem } from '../ui/Menu';
import { NavBar } from '../ui/NavBar';
import { DiffView } from './DiffView';
import { type Folder, hasSomeTests, inOrder, treeOf, unfolded, useFolds, useShownFiles } from './files';

type FilePathProps = { path: string; stacked: boolean; children?: React.ReactNode };

export function FilePath({ path, stacked, children }: FilePathProps) {
  const [dir, name] = splitPath(path);
  return (
    <span className="file-path">
      {stacked ? (
        <>
          <span className="file-name">{name}</span>
          {(dir || children) && (
            <span className="file-under">
              {children}
              <span className="file-dir">{dir.slice(0, -1)}</span>
            </span>
          )}
        </>
      ) : (
        <>
          <span className="file-dir">{dir}</span>
          <span className="file-name">{name}</span>
        </>
      )}
    </span>
  );
}

const icons: Record<FileStatus, typeof DiffAddedIcon> = {
  added: DiffAddedIcon,
  modified: DiffModifiedIcon,
  deleted: DiffRemovedIcon,
  renamed: DiffRenamedIcon,
};

const treeIcons: Record<FileStatus, typeof FileAddedIcon> = {
  added: FileAddedIcon,
  modified: FileDiffIcon,
  deleted: FileRemovedIcon,
  renamed: FileMovedIcon,
};

const endsAtLatest = (pr: PrDetail, { until }: Compare) => until === null || until === pr.updates.at(-1)?.id;

export function compareItems(pr: PrDetail, compare: Compare, { navigate }: Navigation): MenuItem[] {
  const pick = (next: Compare) => () => navigate(paths.changes(pr.id, next), { replace: true });
  const isSince = (id: number | null) =>
    compare.commit === null && compare.since === id && endsAtLatest(pr, compare);
  const older = pr.updates.slice(0, -1).reverse();
  const reviewed = older.find((u) => u.id === pr.lastVotedUpdate);
  return [
    {
      label: 'All changes',
      checked: isSince(null),
      onSelect: pick(everything),
    },
    ...(reviewed
      ? [
          {
            label: 'Since my last review',
            checked: isSince(reviewed.id),
            onSelect: pick({ ...everything, since: reviewed.id }),
          },
        ]
      : []),
    ...older
      .filter((u) => u !== reviewed)
      .map((u) => ({
        label: `Since update ${u.id}`,
        checked: isSince(u.id),
        onSelect: pick({ ...everything, since: u.id }),
      })),
  ];
}

const sum = (files: ChangedFile[], what: keyof LineTotal) => files.reduce((n, f) => n + f[what], 0);

function compareLabel(pr: PrDetail, compare: Compare): string {
  const { commit, since, until } = compare;
  if (commit) return commit.slice(0, 7);
  if (!endsAtLatest(pr, compare))
    return since === null ? `Up to update ${until}` : `Updates ${since} to ${until}`;
  if (since === null) return 'All changes';
  return since === pr.lastVotedUpdate ? 'Since my last review' : `Since update ${since}`;
}

type Props = { pr: PrDetail; compare: Compare; selected: string | null; onSearch: () => void };

export function FileList({ pr, compare, selected, onSearch }: Props) {
  const query = useFiles(pr, compare);
  const { navigation } = useSpace();
  const setViewed = useSetViewed(pr.id);
  const list = useRef<HTMLUListElement>(null);
  const { hideTests, inFolders } = usePrefs();
  const { shown, stays } = useShownFiles(pr, query.data?.files, selected);
  const { isFolded, toggle, reveal } = useFolds(pr.id);
  const route = useRoute();
  const open = selected ?? (route.pr === pr.id ? route.file : null);
  const rows = inFolders ? unfolded(treeOf(shown), isFolded) : shown.map((file) => ({ file, depth: 0 }));
  const isListed = rows.some((r) => 'file' in r && r.file.path === selected);
  useKeptPlace(`files/${pr.id}`, list, query.data !== undefined);
  useLayoutEffect(() => {
    if (open) reveal(open);
  }, [open, reveal]);
  useEffect(() => {
    if (isListed) list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }, [selected, isListed]);

  if (query.isError && !query.data) return <Failure error={query.error} onRetry={query.refetch} />;
  if (!query.data) return <Bones rows={8} />;
  const threadsOn = new Map<string, number>();
  for (const t of pr.threads) {
    if (t.anchor) threadsOn.set(t.anchor.path, (threadsOn.get(t.anchor.path) ?? 0) + 1);
  }
  const commentsOn = (files: ChangedFile[]) =>
    files.reduce(
      (n, f) => n + (threadsOn.get(f.path) ?? 0) + (f.oldPath ? (threadsOn.get(f.oldPath) ?? 0) : 0),
      0,
    );
  const toggleTests = () => {
    setPrefs({ hideTests: !hideTests });
    const at = shown.findIndex((f) => f.path === selected);
    const file = shown[at];
    if (hideTests || route.reading || !file || stays(file)) return;
    const next = shown.slice(at).find(stays) ?? shown.slice(0, at).findLast(stays);
    if (next) navigation.navigate(paths.file(pr.id, next.path, compare), { replace: true });
  };
  const compares = pr.updates.length > 1 || compare.commit !== null;
  const search = (
    <button
      type="button"
      className="icon-button"
      aria-label="Search files and code"
      title="Search files and code"
      onClick={onSearch}
    >
      <SearchIcon />
    </button>
  );
  return (
    <div className="files">
      {compares && (
        <div className="files-compare">
          <Menu
            title="Compare"
            items={compareItems(pr, compare, navigation)}
            className="text-button"
            align="start"
          >
            <span className="ellipsis">{compareLabel(pr, compare)}</span> <ChevronDownIcon />
          </Menu>
          <span className="spacer" />
          {search}
        </div>
      )}
      <div className="files-head">
        <ViewedBox label="All files viewed" files={shown} onViewed={setViewed} />
        <span>{plural(shown.length, 'file')}</span>
        <LineCounts additions={sum(shown, 'additions')} deletions={sum(shown, 'deletions')} />
        <span className="spacer" />
        {hasSomeTests(query.data.files) && (
          <button
            type="button"
            className="icon-button"
            aria-label="Hide test files"
            title="Hide test files"
            aria-pressed={hideTests}
            onClick={toggleTests}
          >
            {hideTests ? <BeakerSlashIcon /> : <BeakerIcon />}
          </button>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label="Folders"
          title="Folders"
          aria-pressed={inFolders}
          onClick={() => setPrefs({ inFolders: !inFolders })}
        >
          <FileDirectoryIcon />
        </button>
        {!compares && search}
      </div>
      <ul
        ref={list}
        data-tree={inFolders || undefined}
        style={
          {
            '--deepest': Math.max(1, ...rows.map((r) => ('folder' in r ? r.folder.depth : r.depth))),
          } as CSSProperties
        }
      >
        {rows.map((row) =>
          'folder' in row ? (
            <FolderRow
              key={row.folder.path}
              folder={row.folder}
              folded={isFolded(row.folder)}
              comments={commentsOn(row.folder.files)}
              onFold={() => toggle(row.folder)}
              onViewed={setViewed}
            />
          ) : (
            <FileRow
              key={row.file.path}
              file={row.file}
              depth={row.depth}
              inTree={inFolders}
              comments={commentsOn([row.file])}
              current={row.file.path === selected}
              to={paths.file(pr.id, row.file.path, compare)}
              onViewed={(v) => setViewed([row.file], v)}
            />
          ),
        )}
      </ul>
    </div>
  );
}

type ViewedBoxProps = {
  label: string;
  files: ChangedFile[];
  onViewed: (files: ChangedFile[], viewed: boolean) => void;
};

function ViewedBox({ label, files, onViewed }: ViewedBoxProps) {
  const seen = files.filter((f) => f.viewed).length;
  const all = files.length > 0 && seen === files.length;
  return (
    <Checkbox label={label} checked={all} mixed={seen > 0 && !all} onChange={() => onViewed(files, !all)} />
  );
}

const CommentCount = ({ n }: { n: number }) =>
  n > 0 && (
    <span className="pr-comments">
      <CommentIcon /> {n}
    </span>
  );

const atDepth = (depth: number) => ({ '--depth': depth }) as CSSProperties;

type FolderRowProps = Pick<ViewedBoxProps, 'onViewed'> & {
  folder: Folder;
  folded: boolean;
  comments: number;
  onFold: () => void;
};

function FolderRow({ folder, folded, comments, onFold, onViewed }: FolderRowProps) {
  const path = folder.path.slice(0, -1);
  return (
    <li className="file-row" style={atDepth(folder.depth)}>
      <button type="button" className="folder" title={path} aria-expanded={!folded} onClick={onFold}>
        {folded ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
        <FileDirectoryFillIcon />
        <span className="file-fit">
          <span className="file-path">
            <span className="file-name">{folder.name.slice(0, -1)}</span>
          </span>
          {folded && (
            <LineCounts
              additions={sum(folder.files, 'additions')}
              deletions={sum(folder.files, 'deletions')}
            />
          )}
        </span>
        {folded && <CommentCount n={comments} />}
      </button>
      <ViewedBox label={`${path} viewed`} files={folder.files} onViewed={onViewed} />
    </li>
  );
}

type RowProps = {
  file: ChangedFile;
  depth: number;
  inTree: boolean;
  comments: number;
  current: boolean;
  to: string;
  onViewed: (viewed: boolean) => void;
};

function FileRow({ file, depth, inTree, comments, current, to, onViewed }: RowProps) {
  const { href, navigation } = useSpace();
  const phone = usePhone();
  const [, name] = splitPath(file.path);
  const Icon = (inTree ? treeIcons : icons)[file.status];
  const box = <Checkbox label={`${name} viewed`} checked={file.viewed} onChange={onViewed} />;
  const counts = file.additions + file.deletions > 0 && <LineCounts {...file} />;
  return (
    <li
      className="file-row"
      style={atDepth(depth)}
      aria-current={current || undefined}
      data-viewed={file.viewed || undefined}
    >
      {!inTree && box}
      <a
        href={href(to)}
        title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey) return;
          e.preventDefault();
          navigation.navigate(to, { replace: !phone && navigation.snapshot().path.includes('/changes/') });
        }}
      >
        {phone && !inTree ? (
          <FilePath path={file.path} stacked>
            {counts}
          </FilePath>
        ) : (
          <span className="file-fit">
            <FilePath path={inTree ? name : file.path} stacked={false} />
            {counts}
          </span>
        )}
        <CommentCount n={comments} />
        <Icon className={`file-${file.status}`} aria-label={file.status} />
      </a>
      {inTree && box}
    </li>
  );
}

function DiffOptions() {
  const phone = usePhone();
  const { wrap, split, ignoreSpace } = usePrefs();
  const items: MenuItem[] = [
    { label: 'Wrap lines', checked: wrap, onSelect: () => setPrefs({ wrap: !wrap }) },
    {
      label: 'Hide whitespace',
      checked: ignoreSpace,
      onSelect: () => setPrefs({ ignoreSpace: !ignoreSpace }),
    },
  ];
  if (!phone)
    items.push({ label: 'Side by side', checked: split, onSelect: () => setPrefs({ split: !split }) });
  return (
    <Menu title="Diff options" items={items} className="icon-button" align="end">
      <GearIcon size={phone ? 20 : 16} />
    </Menu>
  );
}

function placeIn(diff: Element | null | undefined, side: Side): { line?: number; top?: number } {
  const lines = [...(diff?.querySelectorAll<HTMLElement>(`.ln[data-side="${side}"]`) ?? [])];
  const picked = lines.find((l) => l.dataset.selected);
  if (picked) return { line: Number(picked.dataset.at) };
  const edge = diff?.querySelector('.diff-scroll')?.getBoundingClientRect().top ?? 0;
  const first = lines.find((l) => l.getBoundingClientRect().bottom > edge + 1) ?? lines.at(-1);
  return first ? { top: Number(first.dataset.at) } : {};
}

type WholeFileProps = {
  pr: PrDetail;
  set: FileSet;
  file: ChangedFile;
  diff: () => Element | null | undefined;
};

function WholeFile({ pr, set, file, diff }: WholeFileProps) {
  const { navigate } = useSpace().navigation;
  const phone = usePhone();
  if (file.binary) return null;
  const commit = file.newSha ? set.head : set.base;
  const at = commit === pr.headSha ? null : commit;
  return (
    <button
      type="button"
      className="icon-button"
      aria-label="View file"
      title="View file"
      onClick={() => {
        const place = placeIn(diff(), file.newSha ? 'right' : 'left');
        navigate(paths.code(pr.id, file.path, { at, ...place }), { over: true });
      }}
    >
      <FileIcon size={phone ? 20 : 16} />
    </button>
  );
}

type PaneProps = { pr: PrDetail; set: FileSet; file: ChangedFile; onSearch: (text: string) => void };

export function DiffPane({ pr, set, file, onSearch, onTouch }: PaneProps & { onTouch: () => void }) {
  const pane = useRef<HTMLElement>(null);
  const setViewed = useSetViewed(pr.id);
  const [dir, name] = splitPath(file.path);
  const Icon = icons[file.status];
  return (
    <section className="diff-pane" aria-label={file.path} ref={pane} onPointerDown={onTouch}>
      <header className="diff-head">
        <span className="diff-title" title={file.path}>
          <span className="file-dir">{dir}</span>
          <strong>{name}</strong>
        </span>
        {!file.binary && <LineCounts {...file} />}
        <Icon className={`file-${file.status}`} aria-label={file.status} />
        <Checkbox label="Viewed" checked={file.viewed} onChange={(v) => setViewed([file], v)} />
        <WholeFile pr={pr} set={set} file={file} diff={() => pane.current} />
        <DiffOptions />
      </header>
      <DiffView
        key={`${set.base}${set.head}${file.path}`}
        pr={pr}
        set={set}
        file={file}
        onSearch={onSearch}
      />
    </section>
  );
}

type PagerProps = {
  pr: PrDetail;
  set: FileSet;
  compare: Compare;
  selected: string;
  review: React.ReactNode;
  onSearch: (text: string) => void;
};

/** The files to turn through. They stay while the pager is open, or the page on screen would move away. */
function usePages(pr: PrDetail, set: FileSet, selected: string): ChangedFile[] {
  const { inFolders } = usePrefs();
  const { shown } = useShownFiles(pr, set.files, selected);
  const pages = useRef<Set<string>>(null);
  pages.current ??= new Set(shown.map((f) => f.path));
  pages.current.add(selected);
  const all = useMemo(() => inOrder(set.files, inFolders), [set.files, inFolders]);
  return all.filter((f) => pages.current?.has(f.path));
}

export function DiffPager({ pr, set, compare, selected, review, onSearch }: PagerProps) {
  const { navigate } = useSpace().navigation;
  const setViewed = useSetViewed(pr.id);
  const track = useRef<HTMLDivElement>(null);
  const settle = useRef(0);
  const files = usePages(pr, set, selected);
  const index = Math.max(
    0,
    files.findIndex((f) => f.path === selected),
  );
  const file = files[index];
  const shown = useRef(index);

  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    el.scrollTo({ left: index * el.clientWidth, behavior: 'instant' });
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      el.scrollTo({ left: shown.current * width, behavior: 'instant' });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const el = track.current;
    if (!el || shown.current === index) return;
    shown.current = index;
    el.scrollTo({ left: index * el.clientWidth, behavior: 'smooth' });
  }, [index]);

  const go = (to: number) => {
    const next = files[to];
    if (next) navigate(paths.file(pr.id, next.path, compare), { replace: true, animate: false });
  };
  const onScroll = () => {
    window.clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      const el = track.current;
      if (!el || el.clientWidth === 0) return;
      const at = Math.round(el.scrollLeft / el.clientWidth);
      if (at === shown.current || Math.abs(el.scrollLeft - at * el.clientWidth) > 2) return;
      shown.current = at;
      go(at);
    }, 60);
  };
  if (!file) return <p className="empty">This file is no longer part of the pull request</p>;
  const [, name] = splitPath(file.path);
  const next = files.findIndex((f, i) => i > index && !f.viewed);
  return (
    <>
      <NavBar
        title={name}
        detail={
          <>
            {index + 1} of {files.length} {!file.binary && <LineCounts {...file} />}
          </>
        }
      >
        <WholeFile pr={pr} set={set} file={file} diff={() => track.current?.children[index]} />
        <DiffOptions />
      </NavBar>
      <div className="pager" ref={track} onScroll={onScroll}>
        {files.map((f, i) => (
          <div className="page" key={f.path} aria-hidden={i !== index}>
            {Math.abs(i - index) <= 1 && <DiffView pr={pr} set={set} file={f} onSearch={onSearch} />}
          </div>
        ))}
      </div>
      <footer className="action-bar">
        <button
          type="button"
          className="icon-button"
          aria-label="Previous file"
          disabled={index === 0}
          onClick={() => go(index - 1)}
        >
          <ChevronLeftIcon size={24} />
        </button>
        <button
          type="button"
          className={`button big ${file.viewed ? '' : 'primary'}`}
          aria-pressed={file.viewed}
          onClick={() => {
            setViewed([file], !file.viewed);
            if (!file.viewed && next >= 0) go(next);
          }}
        >
          {file.viewed ? 'Viewed' : 'Mark viewed'}
        </button>
        {review}
        <button
          type="button"
          className="icon-button"
          aria-label="Next file"
          disabled={index === files.length - 1}
          onClick={() => go(index + 1)}
        >
          <ChevronRightIcon size={24} />
        </button>
      </footer>
    </>
  );
}

export function CommitList({ pr, selected }: { pr: PrDetail; selected: string | null }) {
  const { navigate } = useSpace().navigation;
  const list = useRef<HTMLUListElement>(null);
  useKeptPlace(`commits/${pr.id}`, list);
  return (
    <ul className="commits" ref={list}>
      {pr.commits.map((c) => {
        const to = paths.changes(pr.id, { ...everything, commit: c.sha });
        return (
          <li key={c.sha} aria-current={c.sha === selected || undefined}>
            <a
              href={to}
              title={c.body || undefined}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey) return;
                e.preventDefault();
                navigate(to);
              }}
            >
              <span className="commit-subject">{c.subject}</span>
              <span className="pr-meta">
                <span className="ellipsis">{c.author}</span>
                <span>{c.sha.slice(0, 7)}</span>
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
