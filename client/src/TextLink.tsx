import { createContext, type MouseEvent, type ReactNode, useContext } from 'react';
import type { Place, PrDetail, Space } from '../../shared/types';
import { useSession, useTeams } from './api';
import { type AzureLink, readAzureLink, type Target } from './azure';
import { useEntrance } from './entrance';
import { addressNow, everything, openAddress, paths } from './router';
import { useSpace } from './space';
import { pagesOf, spaceClient } from './spaces';
import { leavePlace } from './turning';
import { toast } from './ui/Toast';

/** The pull request that a text belongs to. */
export const TextOf = createContext<PrDetail | undefined>(undefined);

const same = (a: string, b: string | null) => a.toLowerCase() === b?.toLowerCase();
const isOf = ({ project }: AzureLink, space: Space) =>
  project !== null && (same(project, space.project) || same(project, space.projectId));

type Asked = Exclude<Target, { kind: 'page' | 'ticket' }>;
type Lead = { space: Space } & ({ path: string } | { asked: Asked; pr: number | null });

function pathTo(target: Asked, pr: number, commit: string): string {
  if (target.kind === 'file') return paths.code(pr, target.file, { at: commit, line: target.line });
  const compare = { ...everything, commit };
  return target.file ? paths.file(pr, target.file, compare) : paths.changes(pr, compare);
}

function leadIn(space: Space, target: Target, pr: PrDetail | undefined): Lead | null {
  if (target.kind === 'page') return { space, path: target.path };
  if (target.kind === 'ticket') return { space, path: paths.item(target.id) };
  const near = pr && (same(target.repo, pr.repo.name) || same(target.repo, pr.repo.id)) ? pr : null;
  if (target.kind === 'commit') {
    const own = near?.commits.find((c) => c.sha.startsWith(target.sha));
    if (near && own) return { space, path: pathTo(target, near.id, own.sha) };
    return target.sha.length === 40 ? { space, asked: target, pr: null } : null;
  }
  return near || /^GC[0-9a-f]{40}$/i.test(target.version)
    ? { space, asked: target, pr: near?.id ?? null }
    : null;
}

/** Where in the app an address leads; null when only the browser can show it. */
function useLead(address: string): Lead | null {
  const { id } = useSpace();
  const { spaces = [] } = useEntrance().data ?? {};
  const pr = useContext(TextOf);
  const hasBoard = Boolean(useTeams().data?.length);
  const adoUrl = useSession().data?.adoUrl;
  const own = spaces.find((s) => s.id === id);
  if (!own || !adoUrl) return null;
  const reference = /^\/pr\/\d+$/.test(address);
  if (reference) return { space: own, path: address };
  for (const space of [own, ...spaces.filter((s) => s !== own)]) {
    const link = readAzureLink(address, space.adoUrl);
    if (!link) continue;
    const { target, project } = link;
    if (target.kind === 'ticket' && space === own) return hasBoard ? leadIn(own, target, pr) : null;
    if (isOf(link, space) || (target.kind === 'ticket' && project === null))
      return leadIn(space, target, space === own ? pr : undefined);
  }
  return null;
}

function refuse(why: string, address: string) {
  const onSelect = () => {
    toast.dismiss();
    window.open(address, '_blank', 'noreferrer');
  };
  toast.error(why, { label: 'Open in Azure DevOps', onSelect });
}

let clicks = 0;

type Props = { href: string; className?: string; children: ReactNode };

/** A link in what people wrote: it opens here whatever the app has a screen for, and the rest in the browser. */
export function TextLink({ href, className, children }: Props) {
  const { id, navigation } = useSpace();
  const lead = useLead(href);
  if (!lead) {
    return (
      <a className={className} href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    );
  }
  const { space } = lead;
  const go = (path: string, from: Element) => {
    if (space.id === id && path === navigation.snapshot().path) {
      const root = from.closest('.conversation');
      const { thread } = navigation.snapshot().route;
      (root?.querySelector(`[data-thread="${thread}"]`) ?? root)?.scrollIntoView();
      return;
    }
    leavePlace(from, navigation);
    if (space.id === id) navigation.navigate(path, { over: true, link: href });
    else openAddress(pagesOf(space) + path, href);
  };
  const ask = async ({ asked, pr }: Extract<Lead, { asked: Asked }>, link: HTMLElement) => {
    const click = ++clicks;
    const here = addressNow();
    const isLeft = () => click !== clicks || addressNow() !== here;
    const query = new URLSearchParams({
      repo: asked.repo,
      version: asked.kind === 'file' ? asked.version : `GC${asked.sha}`,
      ...(asked.kind === 'file' ? { path: asked.file } : {}),
      ...(pr === null ? {} : { pr: `${pr}` }),
    });
    link.setAttribute('aria-busy', 'true');
    try {
      const place = await spaceClient(space).call<Place>('GET', `/place?${query}`);
      if (isLeft()) return;
      if (place.pr === null) refuse('No pull request has this commit', href);
      else go(pathTo(asked, place.pr, place.commit), link);
    } catch (e) {
      if (!isLeft()) refuse((e as Error).message, href);
    } finally {
      link.removeAttribute('aria-busy');
    }
  };
  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    if ('path' in lead) go(lead.path, e.currentTarget);
    else ask(lead, e.currentTarget);
  };
  const address = 'path' in lead ? pagesOf(space) + lead.path : href;
  return (
    <a
      className={className}
      href={address}
      {...('path' in lead ? {} : { target: '_blank', rel: 'noreferrer' })}
      onClick={onClick}
    >
      {children}
    </a>
  );
}
