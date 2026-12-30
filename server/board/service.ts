import type { Board, MovedTicket, Team, Ticket, TicketMove, TicketPr, TicketRef } from '../../shared/types';
import { projectId, publishable, resolveMentions, whoAmI } from '../ado/api';
import { AdoError } from '../ado/client';
import { prAddress, shortName } from '../ado/map';
import { allowed } from '../ado/permissions';
import { cached } from '../cached';
import { config } from '../config';
import { mapLimited } from '../limited';
import * as ado from './ado';
import { createComments, peopleIn, readComment } from './comments';
import { createFinder } from './find';
import {
  ASSIGNED_TO_ME,
  areaTokens,
  assignee,
  boardColumns,
  boardFields,
  boardQuery,
  field,
  isPlaced,
  lanesOf,
  narrowedTo,
  type Phase,
  phasesOf,
  placeName,
  placeOf,
  type Search,
  sprintList,
  type Types,
  ticketQuery,
  ticketRef,
} from './map';
import { besides, changesFor, neighbours, rankBetween } from './move';
import { createNames } from './names';
import { htmlToMarkdown, mentionedIn } from './text';

const SETUP_MS = 10 * 60_000;
const CARDS_MS = 20_000;
const LINKED_PRS = 30;
const CONCURRENCY = 6;
const IN_FULL = 1000;
const LIMITS = { incoming: 200, inProgress: IN_FULL, outgoing: 50 };
const STEP = 200;
/** A query finds 20,000 tickets at most, without saying that there are more. */
const MOST = 19_999;
const MOVED_MS = 60 * 60_000;
const PHASES: Phase[] = ['incoming', 'inProgress', 'outgoing'];
const TEXTS = [
  ['Description', 'System.Description'],
  ['Repro steps', 'Microsoft.VSTS.TCM.ReproSteps'],
  ['Acceptance criteria', 'Microsoft.VSTS.Common.AcceptanceCriteria'],
] as const;
const REF_FIELDS = ['System.Title', 'System.WorkItemType', 'System.State'];
const PR_LINK =
  /^vstfs:\/\/\/Git\/PullRequestId\/([0-9a-f-]{36})(?:%2F|\/)[0-9a-f-]{36}(?:%2F|\/)(\d{1,9})$/i;

function remembered<T>(maxAgeMs: number, load: (key: string) => Promise<T>) {
  const all = new Map<string, ReturnType<typeof cached<T>>>();
  const read = (key: string) => {
    const known = all.get(key) ?? cached(maxAgeMs, () => load(key));
    all.set(key, known);
    return known();
  };
  return Object.assign(read, { forget: () => all.clear() });
}

/** What a board is asked for beyond the usual: tickets that fit a filter, and how often a column was loaded further. */
export type BoardAsk = {
  filter: { people: string[]; types: string[]; tags: string[]; text: string } | null;
  further: Record<string, number>;
};
type Reading = { board: Omit<Board, 'sprints'>; items: ado.RawWorkItem[]; more: Set<Phase> };
const USUAL: BoardAsk = { filter: null, further: {} };

export type Boards = ReturnType<typeof createBoards>;

export function createBoards() {
  const names = createNames();
  const types = cached(SETUP_MS, async (): Promise<Types> => {
    return new Map((await ado.itemTypes()).map((t) => [t.name, t]));
  });
  const teams = cached(SETUP_MS, async (): Promise<Team[]> => {
    const [all, off] = await Promise.all([ado.teams(), ado.boardsAreOff()]);
    const [first] = all;
    if (!first || off) return [];
    try {
      await ado.boards(first.id);
    } catch (e) {
      if (ado.isRefused(e)) return [];
      throw e;
    }
    return all
      .map(({ id, name }) => ({ id, name: shortName(name) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });
  const setup = remembered(SETUP_MS, async (team: string) => {
    const [levels, backlogs, areas] = await Promise.all([
      ado.boards(team),
      ado.backlogs(team),
      ado.areas(team),
    ]);
    const hidden = new Set(
      [backlogs.requirementBacklog, ...backlogs.portfolioBacklogs]
        .filter((b) => backlogs.hiddenBacklogs?.includes(b.id))
        .map((b) => b.name),
    );
    const shown = levels.filter((l) => !hidden.has(l.name));
    const usual = shown.find((l) => l.name === backlogs.requirementBacklog.name) ?? shown[0];
    return { levels: shown, usual, areas, order: backlogs.backlogFields.typeFields.Order ?? null };
  });
  const layout = remembered(SETUP_MS, (key) => {
    const [team = '', id = ''] = key.split('/');
    return ado.board(team, id);
  });
  const tokens = remembered(SETUP_MS, async (depth) => areaTokens(await ado.areaTree(Number(depth))));
  const inWritableAreas = async (items: ado.RawWorkItem[]) => {
    const areaOf = (item: ado.RawWorkItem) => field(item, 'System.AreaPath');
    const areas = [...new Set(items.map(areaOf))];
    try {
      const depth = Math.max(0, ...areas.map((area) => area.split('\\').length - 1));
      const known = await tokens(String(depth));
      const asks = areas.flatMap((area) => {
        const token = known.get(area);
        return token ? [{ area, permission: 'editTickets' as const, token }] : [];
      });
      const answers = await allowed(asks, { refusable: true });
      const closed = new Set(asks.filter((_, i) => !answers[i]).map((a) => a.area));
      return items.filter((item) => !closed.has(areaOf(item)));
    } catch (e) {
      console.error('Could not read who may edit tickets:', (e as Error).message);
      return items;
    }
  };
  let mayChange: { at: number; answer: Promise<boolean> } | null = null;
  const canWrite = (item: ado.RawWorkItem) => {
    if (!mayChange || Date.now() - mayChange.at > SETUP_MS)
      mayChange = { at: Date.now(), answer: ado.mayChange(item) };
    return mayChange.answer;
  };
  const mayComment = async (item: ado.RawWorkItem) =>
    (await inWritableAreas([item])).length > 0 && (await canWrite(item));
  const sprints = remembered(CARDS_MS, async (team: string) => sprintList(await ado.sprints(team)));
  const lastSprints = new Map<string, ReturnType<typeof sprintList>>();
  const sprintsOf = async (team: string) => {
    try {
      lastSprints.set(team, await sprints(team));
    } catch (e) {
      console.error('Could not read the sprints:', (e as Error).message);
    }
    return lastSprints.get(team) ?? [];
  };
  const hasOlder = remembered(SETUP_MS, async (wiql) => (await ado.query(wiql, 1)).length > 0);
  const moved = new Map<number, { board: string; at: number }>();
  const movedOn = (board: string) =>
    [...moved].filter(([, m]) => m.board === board && Date.now() - m.at < MOVED_MS).map(([id]) => id);

  /** What was read of a board stays for all that is asked of it, until it is read anew. */
  const cards = remembered(CARDS_MS, async (key) => {
    const [team = '', id = '', sprint = ''] = key.split('/');
    const [{ levels, areas, order }, raw, known] = await Promise.all([
      setup(team),
      layout(`${team}/${id}`),
      types(),
    ]);
    const read = new Map<number, ado.RawWorkItem>();
    const ids = remembered(Number.POSITIVE_INFINITY, (asked) => {
      const [wiql, top] = JSON.parse(asked) as [string, number];
      return ado.query(wiql, top);
    });
    const find = async (phase: Phase, top: number, how: Pick<Search, 'age' | 'also'>) => {
      const wiql = boardQuery(raw, areas, phase, { order, sprint, ...how });
      return wiql ? ids(JSON.stringify([wiql, top])) : [];
    };
    const goesFurtherBack = async (phase: Phase) => {
      const wiql =
        phase === 'outgoing' && !sprint && boardQuery(raw, areas, phase, { order, sprint, age: 'old' });
      if (!wiql) return false;
      return hasOlder(wiql).catch((e: Error) => {
        console.error('Could not look for older tickets:', e.message);
        return false;
      });
    };
    return remembered(Number.POSITIVE_INFINITY, async (asked): Promise<Reading> => {
      const { filter, further } = JSON.parse(asked) as BoardAsk;
      const also = filter && narrowedTo({ ...filter, people: await names.of(filter.people) }, raw);
      const more = new Set<Phase>();
      const found = await Promise.all(
        PHASES.map(async (phase) => {
          const usual = sprint ? IN_FULL : LIMITS[phase];
          const steps = raw.columns
            .filter((c) => phasesOf(raw, c).includes(phase))
            .map((c) => further[c.id] ?? 0);
          const most = Math.min(MOST, usual + Math.max(0, ...steps) * STEP);
          const isFurther = !also && most > usual;
          const top = also ? usual : most;
          const all = await find(phase, top + 1, { age: isFurther ? 'any' : 'recent' });
          const isCut = all.length > top;
          if (!isCut && (isFurther || !(await goesFurtherBack(phase)))) return all;
          if (also) {
            const chosen = await find(phase, most + 1, { age: 'any', also });
            if (chosen.length > most) more.add(phase);
            return [...all.slice(0, top), ...chosen.slice(0, most)];
          }
          more.add(phase);
          const mine = isCut ? await find(phase, usual, { also: [ASSIGNED_TO_ME] }) : [];
          return [...all.slice(0, top), ...mine];
        }),
      );
      const wanted = new Set([...found.flat(), ...(sprint ? [] : movedOn(`${team}/${id}`))]);
      const unread = [...wanted].filter((one) => !read.has(one));
      for (const item of await ado.items(unread, boardFields(raw, order))) read.set(item.id, item);
      const items = [...wanted].flatMap((one) => read.get(one) ?? []);
      names.learn(items);
      const [writable] = await inWritableAreas(items);
      const board = {
        team,
        level: raw.name,
        levels: levels.map((l) => l.name),
        lanes: lanesOf(raw).map(({ id, name }) => ({ id, name })),
        canMove: writable !== undefined && (await canWrite(writable)),
        columns: boardColumns(raw, items, known, { order, more }),
      };
      return { board, items, more };
    });
  });
  const readBoard = async (key: string, ask: BoardAsk = USUAL) => (await cards(key))(JSON.stringify(ask));

  async function columnOf(item: ado.RawWorkItem, team: string): Promise<string | null> {
    const { levels } = await setup(team);
    for (const level of levels) {
      const place = placeOf(item, await layout(`${team}/${level.id}`));
      if (place) return placeName(place);
    }
    return null;
  }

  async function linked(ids: number[], known: Types): Promise<TicketRef[]> {
    return (await ado.items(ids, REF_FIELDS)).map((item) => ticketRef(item, known));
  }

  async function linkedPrs(item: ado.RawWorkItem): Promise<TicketPr[]> {
    const own = await projectId();
    const links = (item.relations ?? []).flatMap((r) => {
      const [, owner, id] = PR_LINK.exec(r.url) ?? [];
      return owner && id ? [{ owner, id }] : [];
    });
    const found = await mapLimited(links.slice(-LINKED_PRS), CONCURRENCY, ({ owner, id }) =>
      ado.linkedPr(owner, id).then(
        (pr) => ({ ...pr, ours: owner.toLowerCase() === own.toLowerCase(), owner }),
        (e) => {
          if (ado.isRefused(e)) return null;
          throw e;
        },
      ),
    );
    const prs = found.filter((pr) => pr !== null);
    const drafts = await publishable(prs.filter((pr) => pr.ours));
    return prs
      .map((pr): TicketPr => {
        const link = prAddress(pr.repository.name, pr.pullRequestId, pr.ours ? undefined : pr.owner);
        return {
          id: pr.pullRequestId,
          title: pr.title,
          status: pr.status,
          isDraft: pr.isDraft,
          url: pr.ours ? null : link,
          link,
          canPublish: drafts.has(pr.pullRequestId),
        };
      })
      .sort((a, b) => b.id - a.id);
  }

  return {
    teams,
    comments: createComments(),
    ...createFinder({ types, inWritableAreas, canWrite }),
    async board(
      wantedTeam?: string,
      wantedLevel?: string,
      wantedSprint?: string,
      ask?: BoardAsk,
    ): Promise<Board> {
      const all = await teams();
      const team = all.find((t) => t.id === wantedTeam) ?? all[0];
      if (!team) throw new AdoError('There is no board to show', 404);
      const [{ levels, usual }, listed] = await Promise.all([setup(team.id), sprintsOf(team.id)]);
      const level = levels.find((l) => l.name === wantedLevel) ?? usual;
      if (!level)
        return { team: team.id, level: '', levels: [], sprints: [], lanes: [], canMove: false, columns: [] };
      const sprint = listed.find((s) => (wantedSprint === 'current' ? s.when : s.id) === wantedSprint);
      const { board } = await readBoard(`${team.id}/${level.id}/${sprint?.path ?? ''}`, ask);
      return {
        ...board,
        sprints: listed.map(({ id, name, when }) => ({ id, name, when })),
      };
    },
    async move(id: number, to: TicketMove): Promise<MovedTicket> {
      const team = (await teams()).find((t) => t.id === to.team);
      if (!team) throw new AdoError('There is no such board', 404);
      const { levels, areas, order } = await setup(team.id);
      const level = levels.find((l) => l.name === to.level);
      if (!level) throw new AdoError('There is no such board', 404);
      const key = `${team.id}/${level.id}`;
      const raw = await layout(key);
      const column = raw.columns.find((c) => c.id === to.column);
      const lane = lanesOf(raw).find((l) => l.id === to.lane);
      if (!column || !lane || (to.done && !column.isSplit))
        throw new AdoError('The board has no such place', 400);
      const read = async (...fields: string[]) => {
        const [item] = await ado.items([id], fields);
        if (!item) throw new AdoError('This ticket no longer exists', 404);
        return item;
      };
      const changed = () => new AdoError('This ticket was changed meanwhile, so it was not moved', 409);
      try {
        const wanted = [id, to.after, to.before].filter((one) => one !== null);
        const wiql = ticketQuery(id, raw, areas);
        const [{ items, more }, fresh, found, known] = await Promise.all([
          readBoard(`${key}/`),
          ado.items([...new Set(wanted)], boardFields(raw, order)),
          wiql ? ado.query(wiql, 1) : [],
          types(),
        ]);
        const item = fresh.find((one) => one.id === id);
        if (!item) throw new AdoError('This ticket no longer exists', 404);
        if (found.length === 0 || !isPlaced(item, raw))
          throw new AdoError('This ticket is not on the board', 404);
        if (item.rev !== to.rev) throw changed();
        const type = field(item, 'System.WorkItemType');
        if (!column.stateMappings[type])
          throw new AdoError(`${type} tickets do not go in ${column.name}`, 400);
        const nextTo = async (
          one: ado.RawWorkItem | undefined,
          on: ado.RawColumn | undefined,
          backwards: boolean,
        ) => {
          const rank = order && one?.fields[order];
          const phase = on && phasesOf(raw, on).find((p) => p !== 'outgoing' && more.has(p));
          if (typeof rank !== 'number' || !phase) return [];
          const also = [`[${order}] ${backwards ? '<' : '>'} ${rank}`];
          const wiql = boardQuery(raw, areas, phase, { order, sprint: '', also, backwards });
          return wiql ? ado.query(wiql, 2) : [];
        };
        const named = (other: number | null) => fresh.find((one) => one.id === other);
        const unknown = await Promise.all([
          nextTo(named(to.after ?? to.before), column, to.after === null),
          nextTo(item, placeOf(item, raw)?.column, true),
        ])
          .then((ids) => ado.items([...new Set(ids.flat())], boardFields(raw, order)))
          .catch((e: Error) => {
            console.error('Could not read what is next to a ticket:', e.message);
            return [];
          });
        const all = new Map([...items, ...unknown, ...fresh].map((one) => [one.id, one]));
        const columns = boardColumns(raw, [...all.values()], known, { order, more });
        const beside = order ? neighbours(columns, id, to) : null;
        const rank = beside && rankBetween(beside);
        const from = beside && rank !== null ? besides(columns, id) : { after: null, before: null };
        const changes = changesFor(item, raw, { column, lane, done: to.done });
        if (order && typeof rank === 'number') changes.push({ field: order, value: rank });
        let { rev } = item;
        if (changes.length > 0) {
          try {
            ({ rev } = await ado.changeItem(id, rev, changes));
          } catch (e) {
            const now = await read('System.Id').catch(() => item);
            throw now.rev === item.rev ? e : changed();
          }
        }
        moved.set(id, { board: key, at: Date.now() });
        if (!beside || rank !== 'unranked') return { rev, unordered: null, from };
        const parent = (await read('System.Parent')).fields['System.Parent'];
        const unordered = await ado
          .reorder(team.id, {
            ids: [id],
            parentId: typeof parent === 'number' ? parent : 0,
            previousId: beside.above?.id ?? 0,
            nextId: beside.below?.id ?? 0,
          })
          .then(
            () => null,
            (e: Error) => e.message,
          );
        return { rev: (await read('System.Id')).rev, unordered, from };
      } finally {
        cards.forget();
      }
    },
    async ticket(id: number, team?: string): Promise<Ticket> {
      const [item, known, all] = await Promise.all([ado.item(id), types(), teams().catch(() => [])]);
      const viewed = all.find((t) => t.id === team) ?? all[0];
      const related = (rel: string) =>
        (item.relations ?? [])
          .filter((r) => r.rel === rel)
          .map((r) => Number(r.url.split('/').at(-1)))
          .filter(Number.isInteger);
      const [parentId] = related('System.LinkTypes.Hierarchy-Reverse');
      const childIds = related('System.LinkTypes.Hierarchy-Forward');
      const owner = field(item, 'System.TeamProject');
      const [column, refs, prs, rawComments, canComment, me] = await Promise.all([
        viewed ? columnOf(item, viewed.id).catch(() => null) : null,
        linked([...(parentId ? [parentId] : []), ...childIds], known),
        linkedPrs(item),
        ado.comments(id, owner),
        mayComment(item),
        whoAmI(),
      ]);
      const comments = rawComments.map((c) => readComment(c, me.id));
      const people = peopleIn(rawComments);
      const texts = TEXTS.flatMap(([name, key]) => {
        const written = field(item, key);
        const markdown = item.multilineFieldsFormat?.[key]?.toLowerCase() === 'markdown';
        const content = markdown ? written.trim() : htmlToMarkdown(written);
        if (!markdown) people.push(...mentionedIn(written));
        return content ? [{ name, content }] : [];
      });
      const holder = assignee(item);
      return {
        ...ticketRef(item, known),
        rev: item.rev,
        column: column ?? (field(item, 'System.BoardColumn') || null),
        assignee: holder,
        texts,
        comments,
        canComment,
        parent: refs.find((r) => r.id === parentId) ?? null,
        children: refs.filter((r) => r.id !== parentId),
        prs,
        mentions: await resolveMentions(
          [...texts, ...comments].map((t) => t.content),
          [...people, ...(holder ? [holder] : [])],
        ),
        url: `${config.adoBase}/${encodeURIComponent(owner)}/_workitems/edit/${id}`,
      };
    },
    forget() {
      for (const held of [teams, types, setup, layout, tokens, sprints, cards, hasOlder]) held.forget();
      mayChange = null;
    },
  };
}
