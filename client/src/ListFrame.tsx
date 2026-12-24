import {
  ChevronDownIcon,
  GearIcon,
  GitPullRequestIcon,
  type Icon,
  PlusIcon,
  RepoIcon,
  RocketIcon,
  SearchIcon,
} from '@primer/octicons-react';
import type { ReactNode } from 'react';
import { call, queryClient, useRepos } from './api';
import { setPrefs, usePrefs } from './prefs';
import { navigate, paths, type Section } from './router';
import { usePhone } from './ui/hooks';
import { Link } from './ui/Link';
import { Menu, type MenuItem } from './ui/Menu';
import { PullRefresh } from './ui/PullRefresh';
import { toast } from './ui/Toast';

export async function refreshLists() {
  try {
    await call('POST', '/refresh');
    await Promise.all(
      ['prs', 'runs', 'environments'].map((key) => queryClient.invalidateQueries({ queryKey: [key] })),
    );
  } catch (e) {
    toast.error((e as Error).message);
  }
}

export const inRepos = (repos: string[], id: string) => repos.length === 0 || repos.includes(id);

export const matches = (text: string, ...fields: (string | number | undefined)[]) => {
  const hay = fields.join(' ').toLowerCase();
  return text
    .toLowerCase()
    .split(/\s+/)
    .every((word) => hay.includes(word));
};

export function useRepoFilter(): { items: MenuItem[]; label: string } {
  const { repos: chosen } = usePrefs();
  const repos = [...(useRepos().data ?? [])].sort((a, b) => a.short.localeCompare(b.short));
  const names = repos.filter((r) => chosen.includes(r.id)).map((r) => r.short);
  const toggle = (id: string) => () =>
    setPrefs({ repos: chosen.includes(id) ? chosen.filter((c) => c !== id) : [...chosen, id] });
  return {
    label:
      names.length === 0
        ? 'All repositories'
        : names.length <= 2
          ? names.join(', ')
          : `${names.length} repositories`,
    items: [
      { label: 'All repositories', checked: chosen.length === 0, onSelect: () => setPrefs({ repos: [] }) },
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
];

type SectionTabsProps = { section: Section; waiting: Record<Section, number>; className: string };

export function SectionTabs({ section, waiting, className }: SectionTabsProps) {
  const phone = usePhone();
  return (
    <div className={className} role="tablist" aria-label="Section">
      {sections.map(({ id, label, path, icon: SectionIcon }) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={id === section}
          onClick={() => navigate(path, { replace: true, animate: false })}
        >
          {phone && <SectionIcon size={24} />}
          <span>{label}</span>
          {waiting[id] > 0 && <span className="count">{waiting[id]}</span>}
        </button>
      ))}
    </div>
  );
}

type FrameProps = {
  name: string;
  hidden: boolean;
  views: ReactNode;
  text: string;
  onText: (text: string) => void;
  addLabel: string;
  onAdd: (() => void) | null;
  onSettings: () => void;
  children: ReactNode;
};

export function ListFrame(props: FrameProps) {
  const { name, hidden, views, text, onText, addLabel, onAdd, onSettings, children } = props;
  const phone = usePhone();
  const filter = useRepoFilter();
  const search = (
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
  return (
    <section className="pane list-pane" aria-label={name} hidden={hidden}>
      {phone ? (
        <>
          <header className="nav-bar">
            <Menu title="Repositories" items={filter.items} className="nav-title">
              <RepoIcon />
              <span>{filter.label}</span>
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
          <div className="nav-tabs">{views}</div>
        </>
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
      <PullRefresh onRefresh={refreshLists}>
        {phone && <div className="list-search">{search}</div>}
        {children}
      </PullRefresh>
    </section>
  );
}

type RowProps = { to: string; selected: boolean; unread?: boolean; children: ReactNode };

export function ListRow({ to, selected, unread, children }: RowProps) {
  return (
    <li>
      <Link to={to} className="pr-row" aria-current={selected || undefined} data-unread={unread || undefined}>
        {children}
      </Link>
    </li>
  );
}
