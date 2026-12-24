import {
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CommentIcon,
  DiffAddedIcon,
  DiffModifiedIcon,
  DiffRemovedIcon,
  DiffRenamedIcon,
  GearIcon,
} from '@primer/octicons-react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ChangedFile, FileStatus, PrDetail } from '../../../shared/types';
import { type FileSet, useFiles, useSetViewed } from '../api';
import { plural, splitPath } from '../format';
import { setPrefs, usePrefs } from '../prefs';
import { type Compare, everything, goUp, navigate, paths } from '../router';
import { Bones, Checkbox, Failure } from '../ui/bits';
import { usePhone } from '../ui/hooks';
import { Menu, type MenuItem } from '../ui/Menu';
import { DiffView } from './DiffView';

const icons: Record<FileStatus, typeof DiffAddedIcon> = {
  added: DiffAddedIcon,
  modified: DiffModifiedIcon,
  deleted: DiffRemovedIcon,
  renamed: DiffRenamedIcon,
};

export function compareItems(pr: PrDetail, compare: Compare): MenuItem[] {
  const pick = (next: Compare) => () => navigate(paths.changes(pr.id, next), { replace: true });
  const older = pr.updates.slice(0, -1).reverse();
  const reviewed = older.find((u) => u.id === pr.lastVotedUpdate);
  return [
    {
      label: 'All changes',
      checked: compare.commit === null && compare.since === null,
      onSelect: pick(everything),
    },
    ...(reviewed
      ? [
          {
            label: 'Since my last review',
            checked: compare.since === reviewed.id,
            onSelect: pick({ commit: null, since: reviewed.id }),
          },
        ]
      : []),
    ...older
      .filter((u) => u !== reviewed)
      .map((u) => ({
        label: `Since update ${u.id}`,
        checked: compare.since === u.id,
        onSelect: pick({ commit: null, since: u.id }),
      })),
  ];
}

function compareLabel(pr: PrDetail, { commit, since }: Compare): string {
  if (commit) return commit.slice(0, 7);
  if (since === null) return 'All changes';
  return since === pr.lastVotedUpdate ? 'Since my last review' : `Since update ${since}`;
}

type Props = { pr: PrDetail; compare: Compare; selected: string | null };

export function FileList({ pr, compare, selected }: Props) {
  const query = useFiles(pr, compare);
  const setViewed = useSetViewed(pr.id);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (selected) list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  if (query.isError && !query.data) return <Failure error={query.error} onRetry={query.refetch} />;
  if (!query.data) return <Bones rows={8} />;
  const { files } = query.data;
  const seen = files.filter((f) => f.viewed).length;
  const comments = new Map<string, number>();
  for (const t of pr.threads) {
    if (t.anchor) comments.set(t.anchor.path, (comments.get(t.anchor.path) ?? 0) + 1);
  }
  return (
    <div className="files">
      <div className="files-head">
        <Checkbox
          label="All files viewed"
          checked={files.length > 0 && seen === files.length}
          mixed={seen > 0 && seen < files.length}
          onChange={() => setViewed(files, seen !== files.length)}
        />
        <span>{plural(files.length, 'changed file')}</span>
        <span className="spacer" />
        {(pr.updates.length > 1 || compare.commit) && (
          <Menu title="Compare" items={compareItems(pr, compare)} className="text-button" align="end">
            {compareLabel(pr, compare)} <ChevronDownIcon />
          </Menu>
        )}
      </div>
      <ul ref={list}>
        {files.map((f) => (
          <FileRow
            key={f.path}
            file={f}
            comments={(comments.get(f.path) ?? 0) + (f.oldPath ? (comments.get(f.oldPath) ?? 0) : 0)}
            current={f.path === selected}
            to={paths.file(pr.id, f.path, compare)}
            onViewed={(v) => setViewed([f], v)}
          />
        ))}
      </ul>
    </div>
  );
}

type RowProps = {
  file: ChangedFile;
  comments: number;
  current: boolean;
  to: string;
  onViewed: (viewed: boolean) => void;
};

function FileRow({ file, comments, current, to, onViewed }: RowProps) {
  const phone = usePhone();
  const [dir, name] = splitPath(file.path);
  const Icon = icons[file.status];
  return (
    <li className="file-row" aria-current={current || undefined} data-viewed={file.viewed || undefined}>
      <Checkbox label={`${name} viewed`} checked={file.viewed} onChange={onViewed} />
      <a
        href={to}
        title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey) return;
          e.preventDefault();
          navigate(to, { replace: !phone && window.location.pathname.includes('/changes/') });
        }}
      >
        <span className="file-path">
          {phone ? (
            <>
              <span className="file-name">{name}</span>
              {dir && <span className="file-dir">{dir.slice(0, -1)}</span>}
            </>
          ) : (
            <>
              <span className="file-dir">{dir}</span>
              <span className="file-name">{name}</span>
            </>
          )}
        </span>
        {comments > 0 && (
          <span className="pr-comments">
            <CommentIcon /> {comments}
          </span>
        )}
        <Icon className={`file-${file.status}`} aria-label={file.status} />
      </a>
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

function Counts({ file }: { file: ChangedFile }) {
  if (file.binary) return null;
  return (
    <span className="counts">
      <span className="tone-good">+{file.additions}</span> <span className="tone-bad">−{file.deletions}</span>
    </span>
  );
}

export function DiffPane({ pr, set, file }: { pr: PrDetail; set: FileSet; file: ChangedFile }) {
  const setViewed = useSetViewed(pr.id);
  const [dir, name] = splitPath(file.path);
  const Icon = icons[file.status];
  return (
    <section className="diff-pane" aria-label={file.path}>
      <header className="diff-head">
        <span className="diff-title" title={file.path}>
          <span className="file-dir">{dir}</span>
          <strong>{name}</strong>
        </span>
        <Counts file={file} />
        <Icon className={`file-${file.status}`} aria-label={file.status} />
        <Checkbox label="Viewed" checked={file.viewed} onChange={(v) => setViewed([file], v)} />
        <DiffOptions />
      </header>
      <DiffView key={`${set.base}${set.head}${file.path}`} pr={pr} set={set} file={file} />
    </section>
  );
}

type PagerProps = { pr: PrDetail; set: FileSet; compare: Compare; selected: string; review: React.ReactNode };

export function DiffPager({ pr, set, compare, selected, review }: PagerProps) {
  const setViewed = useSetViewed(pr.id);
  const track = useRef<HTMLDivElement>(null);
  const settle = useRef(0);
  const index = Math.max(
    0,
    set.files.findIndex((f) => f.path === selected),
  );
  const file = set.files[index];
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
    const next = set.files[to];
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
  const next = set.files.findIndex((f, i) => i > index && !f.viewed);
  return (
    <>
      <header className="nav-bar">
        <button type="button" className="icon-button" aria-label="Back" onClick={() => goUp()}>
          <ChevronLeftIcon size={24} />
        </button>
        <span className="nav-heading">
          <strong className="ellipsis">{name}</strong>
          <span>
            {index + 1} of {set.files.length} <Counts file={file} />
          </span>
        </span>
        <DiffOptions />
      </header>
      <div className="pager" ref={track} onScroll={onScroll}>
        {set.files.map((f, i) => (
          <div className="page" key={f.path} aria-hidden={i !== index}>
            {Math.abs(i - index) <= 1 && <DiffView pr={pr} set={set} file={f} />}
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
          disabled={index === set.files.length - 1}
          onClick={() => go(index + 1)}
        >
          <ChevronRightIcon size={24} />
        </button>
      </footer>
    </>
  );
}

export function CommitList({ pr, selected }: { pr: PrDetail; selected: string | null }) {
  return (
    <ul className="commits">
      {pr.commits.map((c) => {
        const to = paths.changes(pr.id, { commit: c.sha, since: null });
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
