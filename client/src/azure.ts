import { inOrganization } from '../../shared/address';
import { type Compare, everything, paths } from './paths';

/** What an address in Azure DevOps names, among what the app can show. */
export type Target =
  | { kind: 'page'; path: string }
  | { kind: 'ticket'; id: number }
  | { kind: 'commit'; repo: string; sha: string; file: string | null }
  | { kind: 'file'; repo: string; version: string; file: string; line: number | null };
/** `project` is a name or an id, and null in the address of a ticket that names only its organization. */
export type AzureLink = { project: string | null; target: Target };

const LISTS = ['_boards/board', '_backlogs/backlog', '_sprints/taskboard', '_sprints/backlog'];
const TESTS = 'ms.vss-test-web.build-test-results-tab';
const LONGEST_ID = 15;

type Param = (name: string) => string;

const numberIn = (text = '') => (/^\d+$/.test(text) && text.length <= LONGEST_ID ? Number(text) : 0);
const page = (path: string): Target => ({ kind: 'page', path });

function stepsOf(url: URL, adoUrl: string): string[] | null {
  const root = new URL(adoUrl).pathname.replace(/\/+$/, '');
  try {
    return url.pathname.slice(root.length).split('/').map(decodeURIComponent).filter(Boolean);
  } catch {
    return null;
  }
}

function ticketAt([first = '', second = '', third = '', ...rest]: string[], param: Param): number {
  const [name, view] = [first.toLowerCase(), second.toLowerCase()];
  if (name === '_workitems' && view === 'edit') return rest.length === 0 ? numberIn(third) : 0;
  if (name === '_workitems' && !view) return numberIn(param('id'));
  return LISTS.includes(`${name}/${view}`) ? numberIn(param('workitem')) : 0;
}

function prPage(id: number, param: Param): Target {
  const [file, thread, line] = [
    param('path').replace(/^\/+/, ''),
    numberIn(param('discussionId')),
    numberIn(param('line')),
  ];
  const until = numberIn(param('iteration')) || null;
  const compare: Compare = until
    ? { commit: null, since: numberIn(param('base')) || null, until }
    : everything;
  const tab = param('_a').toLowerCase();
  if (thread) return page(paths.thread(id, thread));
  if (file && line && !until) return page(paths.code(id, file, { at: null, line }));
  if (file) return page(paths.file(id, file, compare));
  if (tab === 'files' || until) return page(paths.changes(id, compare));
  return page(paths.pr(id, tab === 'commits' ? 'commits' : 'conversation'));
}

function inRepo([repo = '', what = '', id = '', ...rest]: string[], param: Param): Target | null {
  const kind = what.toLowerCase();
  const file = param('path').replace(/^\/+/, '');
  if (rest.length > 0) return null;
  if (kind === 'pullrequest') return numberIn(id) ? prPage(numberIn(id), param) : null;
  if (kind === 'commit' && /^[0-9a-f]{7,40}$/i.test(id))
    return { kind: 'commit', repo, sha: id.toLowerCase(), file: file || null };
  const version = param('version');
  const reads = ['', 'contents', 'preview'].includes(param('_a').toLowerCase());
  if (what || !file || file.endsWith('/') || !reads || !/^(G[BCT].+)?$/i.test(version)) return null;
  return { kind: 'file', repo, version, file, line: numberIn(param('line')) || null };
}

function runPage([what = 'results', ...rest]: string[], param: Param): Target | null {
  const id = numberIn(param('buildId'));
  if (!id || rest.length > 0 || !['results', 'index'].includes(what.toLowerCase())) return null;
  const view = param('view').toLowerCase();
  const step = param('t').toLowerCase();
  const test = { run: numberIn(param('runId')), id: numberIn(param('resultId')) };
  if (view === TESTS) return page(test.run && test.id ? paths.test(id, test) : paths.run(id));
  if (view && view !== 'results' && view !== 'logs') return null;
  return page(/^[0-9a-f-]+$/.test(step) ? paths.log(id, step) : paths.run(id));
}

/** Reads an address of the organization at `adoUrl`; null for any other, and for what the app cannot show. */
export function readAzureLink(address: string, adoUrl: string): AzureLink | null {
  const url = adoUrl && URL.canParse(address) ? inOrganization(address, adoUrl) : null;
  const steps = url && stepsOf(url, adoUrl);
  if (!steps) return null;
  const given = [...url.searchParams];
  const param: Param = (name) => given.find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1] ?? '';
  const first = steps[0]?.toLowerCase();
  if (first === '_workitems') {
    const id = ticketAt(steps, param);
    return id ? { project: null, target: { kind: 'ticket', id } } : null;
  }
  // Azure DevOps leaves the project out of the address of a repository with the same name.
  const [project = '', area = '', ...rest] = first === '_git' ? [steps[1] ?? '', ...steps] : steps;
  const id = ticketAt([area, ...rest], param);
  const target: Target | null = id
    ? { kind: 'ticket', id }
    : area.toLowerCase() === '_git'
      ? inRepo(rest, param)
      : area.toLowerCase() === '_build'
        ? runPage(rest, param)
        : null;
  return target && { project, target };
}
