import {
  ChevronDownIcon,
  GearIcon,
  GitPullRequestIcon,
  type Icon,
  PlusIcon,
  ProjectIcon,
  RepoIcon,
  RocketIcon,
  SearchIcon,
} from '@primer/octicons-react';
import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { useRepos, useTeams } from './api';
import { useSpacePrefs } from './prefs';
import { paths, type Section } from './router';
import { SpaceSwitch } from './SpaceSwitch';
import { type SpaceClient, useSpace } from './space';
import { useKeptPlace } from './turning';
import { usePhone } from './ui/hooks';
import { Link } from './ui/Link';
import { Menu, type MenuItem, type rowMenu } from './ui/Menu';
import { PullRefresh } from './ui/PullRefresh';
import { toast } from './ui/Toast';

/** Reads the lists of a space again, from Azure DevOps. */
export async function refreshLists({ call, queryClient }: SpaceClient) {
  try {
    await call('POST', '/refresh');
    await Promise.all(
      ['prs', 'found', 'runs', 'environments', 'board'].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );
  } catch (e) {
    toast.error((e as Error).message);
  }
}

export function useRepoFilter(): { items: MenuItem[]; label: string } {
  const { prefs } = useSpace();
  const { repos: chosen } = useSpacePrefs();
  const repos = [...(useRepos().data ?? [])].sort((a, b) => a.short.localeCompare(b.short));
  const names = repos.filter((r) => chosen.includes(r.id)).map((r) => r.short);
  const toggle = (id: string) => () =>
    prefs.set({ repos: chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id] });
  return {
    label:
      names.length === 0
        ? 'All repositories'
        : names.length <= 2
          ? names.join(', ')
          : `${names.length} repositories`,
    items: [
      { label: 'All repositories', checked: chosen.length === 0, onSelect: () => prefs.set({ repos: [] }) },
      'divider',
      ...repos.map((r) => ({
        label: r.short,
        checked: chosen.includes(r.id),
        staysOpen: true,
        onSelect: toggle(r.id),
      })),
    ],
  };
}

const sections: { id: Section; label: string; path: string; icon: Icon }[] = [
  { id: 'prs', label: 'Pull requests', path: paths.list, icon: GitPullRequestIcon },
  { id: 'pipelines', label: 'Pipelines', path: paths.pipelines, icon: RocketIcon },
  { id: 'board', label: 'Board', path: paths.board, icon: ProjectIcon },
];

type SectionTabsProps = { section: Section; waiting: Record<Section, number>; className: string };

export function SectionTabs({ section, waiting, className }: SectionTabsProps) {
  const { navigate } = useSpace().navigation;
  const phone = usePhone();
  const hasBoard = Boolean(useTeams().data?.length);
  const shown = sections.filter((s) => s.id !== 'board' || hasBoard);
  const tabs = (
    <div className={className} role="tablist" aria-label="Section">
      {shown.map(({ id, label, path, icon: SectionIcon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={id === section}
          onClick={() => navigate(path, { replace: true, animate: false })}
        >
          {phone && <SectionIcon size={24} />}
          <span data-text={label}>{label}</span>
          {waiting[id] > 0 && <span className="count">{waiting[id]}</span>}
        </button>
      ))}
    </div>
  );
  if (!phone) return tabs;
  return (
    <nav className="tab-bar">
      {tabs}
      <SpaceSwitch place="tab-bar" />
    </nav>
  );
}

type SearchProps = { name: string; text: string; onText: (text: string) => void };

export function Search({ name, text, onText }: SearchProps) {
  return (
    <label className="search">
      <SearchIcon />
      <input
        type="search"
        placeholder="Filter"
        aria-label={`Filter ${name.toLowerCase()}`}
        value={text}
        onChange={(e) => onText(e.target.value)}
      />
    </label>
  );
}

type FrameProps = {
  name: string;
  hidden: boolean;
  views: ReactNode;
  /** Stands next to the text field. */
  filter?: ReactNode;
  text: string;
  onText: (text: string) => void;
  addLabel: string;
  onAdd: (() => void) | null;
  onSettings: () => void;
  onRefreshed?: () => void;
  children: ReactNode;
};

export function ListFrame(props: FrameProps) {
  const { name, hidden, views, filter, text, onText, addLabel, onAdd, onSettings, onRefreshed, children } =
    props;
  const space = useSpace();
  const phone = usePhone();
  const repos = useRepoFilter();
  const list = useRef<HTMLDivElement>(null);
  useKeptPlace(`list/${name}`, list);
  const search = (
    <>
      <Search name={name} text={text} onText={onText} />
      {filter}
    </>
  );
  return (
    <section className="pane list-pane" aria-label={name} hidden={hidden}>
      {phone ? (
        <header className="nav-bar">
          <Menu title="Repositories" items={repos.items} className="nav-title">
            <RepoIcon />
            <span>{repos.label}</span>
            <ChevronDownIcon />
          </Menu>
          {onAdd && (
            <button type="button" className="icon-button" aria-label={addLabel} onClick={onAdd}>
              <PlusIcon size={20} />
            </button>
          )}
          <button type="button" className="icon-button" aria-label="Settings" onClick={onSettings}>
            <GearIcon size={20} />
          </button>
        </header>
      ) : (
        <div className="list-tools">
          {views}
          <div className="list-tools-row">
            {search}
            {onAdd && (
              <button type="button" className="button icon-only" aria-label={addLabel} onClick={onAdd}>
                <PlusIcon />
              </button>
            )}
          </div>
        </div>
      )}
      <PullRefresh onRefresh={() => refreshLists(space).then(onRefreshed)}>
        {phone && (
          <>
            <div className="nav-tools">{search}</div>
            <div className="nav-tabs">{views}</div>
          </>
        )}
        <div ref={list}>{children}</div>
      </PullRefresh>
    </section>
  );
}

type RowProps = {
  to: string;
  over?: boolean;
  selected: boolean;
  unread?: boolean;
  menu?: ReturnType<typeof rowMenu>;
  children: ReactNode;
};

export function ListRow({ to, over, selected, unread, menu, children }: RowProps) {
  const row = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    if (selected) row.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  return (
    <li ref={row}>
      <Link
        {...menu}
        to={to}
        over={over}
        className="pr-row"
        aria-current={selected || undefined}
        data-unread={unread || undefined}
      >
        {children}
      </Link>
    </li>
  );
}
