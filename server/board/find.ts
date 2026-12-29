import { isAddress, matches, workItemIn } from '../../shared/search';
import type { TicketRef } from '../../shared/types';
import { workItemInAddress } from '../ado/address';
import { AdoError } from '../ado/client';
import { branchName } from '../ado/map';
import type { RawPr } from '../ado/raw';
import { config } from '../config';
import * as ado from './ado';
import { field, inStatesNamed, itemsQuery, RECENT_DAYS, type Types, ticketRef, titleHas } from './map';

const COMPARED = 200;
const FOUND = 50;
const NAMED = 20;
const MINE = 20;
const RECENT = 30;
const PATIENCE_MS = 10_000;
const FIELDS = ['System.Title', 'System.WorkItemType', 'System.State', 'System.AreaPath'];
const REFUSABLE = { refusable: true };
const none: number[] = [];

const USUAL: Record<string, string> = { Closed: 'Completed', Done: 'Completed', Removed: 'Removed' };
const categoryIn = (state: { name: string; category?: string }) => state.category ?? USUAL[state.name];

const IN_TEXT = /(?<![\w&])(?:AB)?#(\d{1,9})\b|\/_workitems\/edit\/(\d{1,9})\b/gi;
const IN_NAME = /(?<![\p{N}.!#])(\d{3,9})(?![\p{L}\p{N}]|\.\d)/gu;

export function itemsNamedBy({
  sourceRefName,
  title,
  description = '',
}: Pick<RawPr, 'sourceRefName' | 'title' | 'description'>): number[] {
  const name = `${branchName(sourceRefName)} ${title}`;
  const found = [...name.matchAll(IN_TEXT), ...name.matchAll(IN_NAME), ...description.matchAll(IN_TEXT)];
  return [...new Set(found.map(([, a, b]) => Number(a ?? b)))].filter((id) => id > 0).slice(0, NAMED);
}

async function soon<T>(job: Promise<T>): Promise<T> {
  const late = Bun.sleep(PATIENCE_MS).then(() => {
    throw new AdoError('Azure DevOps is taking too long to answer', 504);
  });
  return Promise.race([job, late]);
}

type Deps = {
  types: () => Promise<Types>;
  inWritableAreas: (items: ado.RawWorkItem[]) => Promise<ado.RawWorkItem[]>;
  canWrite: (item: ado.RawWorkItem) => Promise<boolean>;
};

export function createFinder({ types, inWritableAreas, canWrite }: Deps) {
  const categoryOf = (item: ado.RawWorkItem, known: Types) => {
    const name = field(item, 'System.State');
    const state = known.get(field(item, 'System.WorkItemType'))?.states?.find((s) => s.name === name);
    return categoryIn(state ?? { name });
  };
  const statesOf = (known: Types, ...categories: (string | undefined)[]) => {
    const all = [...known.values()].flatMap((t) => t.states ?? []);
    const others = new Set(all.filter((s) => !categories.includes(categoryIn(s))).map((s) => s.name));
    return [...new Set(all.map((s) => s.name))].filter((name) => !others.has(name));
  };
  const onlyOpen = (known: Types) => {
    const over = statesOf(known, 'Completed', 'Removed');
    return over.length > 0 ? [inStatesNamed(over, 'NOT ')] : [];
  };
  const ids = (where: string[], top: number) => ado.query(itemsQuery(where), top, REFUSABLE);

  async function read(found: number[], known: Types): Promise<ado.RawWorkItem[]> {
    const items = await ado.items([...new Set(found)], FIELDS, REFUSABLE);
    const writable = await inWritableAreas(items.filter((item) => categoryOf(item, known) !== 'Removed'));
    if (writable[0] && !(await canWrite(writable[0])))
      throw new AdoError('You are not allowed to change work items', 403);
    return writable;
  }

  async function titled(text: string, known: Types): Promise<number[]> {
    const words = titleHas(text);
    const closed = statesOf(known, 'Completed');
    const found = await Promise.all([
      ids([...words, ...onlyOpen(known)], COMPARED),
      closed.length > 0 ? ids([...words, inStatesNamed(closed)], COMPARED) : none,
    ]);
    return found.flat();
  }

  async function find(text: string): Promise<TicketRef[]> {
    const pasted = isAddress(text);
    const number = pasted ? workItemInAddress(text.trim(), config.adoBase) : workItemIn(text);
    const known = await types();
    const [named, others] = await Promise.allSettled([
      number === null ? none : ids([`[System.Id] = ${number}`], 1),
      pasted ? none : titled(text, known),
    ]);
    if (named.status === 'rejected') throw named.reason;
    if (others.status === 'rejected' && named.value.length === 0) throw others.reason;
    const items = await read([...named.value, ...(others.status === 'fulfilled' ? others.value : [])], known);
    const rank = (item: ado.RawWorkItem) =>
      item.id === number ? 0 : categoryOf(item, known) === 'Completed' ? 2 : 1;
    return items
      .filter((item) => item.id === number || matches(text, field(item, 'System.Title')))
      .sort((a, b) => rank(a) - rank(b))
      .slice(0, FOUND)
      .map((item) => ticketRef(item, known));
  }

  async function suggest(pr: RawPr): Promise<TicketRef[]> {
    const known = await types();
    const open = onlyOpen(known);
    const named = itemsNamedBy(pr);
    const answers = await Promise.allSettled([
      named.length > 0 ? ids([`[System.Id] IN (${named.join(', ')})`], NAMED) : none,
      ids(['[System.AssignedTo] = @me', ...open], MINE),
      ids([`[System.ChangedDate] >= @today - ${RECENT_DAYS}`, ...open], RECENT),
    ]);
    const failed = answers.find((a) => a.status === 'rejected');
    const [exist = none, mine = none, recent = none] = answers.map((a) =>
      a.status === 'fulfilled' ? a.value : none,
    );
    if (failed && exist.length + mine.length + recent.length === 0) throw failed.reason;
    const items = await read([...named.filter((id) => exist.includes(id)), ...mine, ...recent], known);
    return items.map((item) => ticketRef(item, known));
  }

  return {
    find: (text: string) => soon(find(text)),
    suggest: (pr: RawPr) => soon(suggest(pr)),
  };
}
