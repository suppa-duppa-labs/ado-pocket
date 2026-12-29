import { arranged, byOrder, usualLane } from '../../shared/board';
import { fold } from '../../shared/search';
import type { Board, Lane, Person, Sprint, TicketIcon, TicketRef, TicketType } from '../../shared/types';
import { person } from '../ado/map';
import { areaToken } from '../ado/permissions';
import type { RawIdentity } from '../ado/raw';
import type { RawArea, RawAreas, RawBoard, RawColumn, RawItemType, RawSprint, RawWorkItem } from './ado';

export const RECENT_DAYS = 183;
const NEUTRAL = '#6e7781';
const TITLE_PARTS = 6;

const ICONS: Record<string, TicketIcon> = {
  icon_book: 'book',
  icon_insect: 'bug',
  icon_crown: 'milestone',
  icon_trophy: 'trophy',
  icon_clipboard: 'task',
  icon_check_box: 'task',
  icon_list: 'task',
  icon_test_plan: 'flask',
  icon_test_suite: 'flask',
  icon_test_case: 'flask',
  icon_test_step: 'flask',
  icon_test_parameter: 'flask',
  icon_test_beaker: 'flask',
  icon_chat_bubble: 'comment',
  icon_review: 'comment',
  icon_response: 'comment',
  icon_flame: 'flame',
  icon_traffic_cone: 'alert',
  icon_clipboard_issue: 'alert',
  icon_star: 'star',
  icon_gear: 'gear',
};

export type Types = Map<string, RawItemType>;

const color = (value: string | undefined) =>
  value && /^[0-9a-f]{6}$/i.test(value) ? `#${value.toLowerCase()}` : NEUTRAL;
const text = (value: unknown) => (typeof value === 'string' ? value : '');
export const isIdentity = (value: unknown): value is RawIdentity =>
  typeof value === 'object' && value !== null && 'id' in value && 'displayName' in value;

export const assignee = (item: RawWorkItem): Person | null => {
  const value = item.fields['System.AssignedTo'];
  return isIdentity(value) ? person(value) : null;
};
export function ticketType(name: string, types: Types): TicketType {
  const known = types.get(name);
  return { name, icon: ICONS[known?.icon?.id ?? ''] ?? 'ticket', color: color(known?.color) };
}
export function ticketRef(item: RawWorkItem, types: Types): TicketRef {
  const type = text(item.fields['System.WorkItemType']);
  const state = text(item.fields['System.State']);
  return {
    id: item.id,
    title: text(item.fields['System.Title']),
    type: ticketType(type, types),
    state: {
      name: state,
      color: color(types.get(type)?.states?.find((s) => s.name === state)?.color),
    },
  };
}
export const field = (item: RawWorkItem, name: string) => text(item.fields[name]);
const tagsOf = (item: RawWorkItem) =>
  field(item, 'System.Tags')
    .split(';')
    .map((tag) => tag.trim())
    .filter(Boolean);

export const quoted = (value: string) => `'${value.replaceAll("'", "''")}'`;

function inAreas({ field: { referenceName }, values }: RawAreas) {
  const parts = values.map(
    (a) => `[${referenceName}] ${a.includeChildren ? 'UNDER' : '='} ${quoted(a.value)}`,
  );
  return `(${parts.join(' OR ')})`;
}

const lastOf = (path: string, parts: number) => path.split('\\').slice(-parts).join('\\');

/** As much of the end of a path as tells it from the others: releases often number their sprints alike. */
function nameAmong(path: string, all: string[]) {
  for (let parts = 1; ; parts++) {
    const name = lastOf(path, parts);
    if (name === path || !all.some((other) => other !== path && lastOf(other, parts) === name)) return name;
  }
}

const startOf = ({ attributes }: RawSprint) => attributes.startDate ?? '';
const finishOf = ({ attributes }: RawSprint) => attributes.finishDate ?? '';
const latestFirst = (a: RawSprint, b: RawSprint) =>
  startOf(b).localeCompare(startOf(a)) || finishOf(a).localeCompare(finishOf(b));
const soonestFirst = (a: RawSprint, b: RawSprint) =>
  Number(!startOf(a)) - Number(!startOf(b)) ||
  startOf(a).localeCompare(startOf(b)) ||
  finishOf(a).localeCompare(finishOf(b));

/** A release that a team selects next to the sprints in it is not the sprint it works in. */
function currentSprint(all: RawSprint[]): RawSprint | undefined {
  const holdsOthers = (s: RawSprint) => all.some((other) => other.path.startsWith(`${s.path}\\`));
  const latest = (when: 'past' | 'current', from: RawSprint[]) =>
    from.filter((s) => s.attributes.timeFrame === when).sort(latestFirst)[0];
  const sprints = all.filter((s) => !holdsOthers(s));
  return latest('current', sprints) ?? latest('past', sprints) ?? latest('current', all);
}

export function sprintList(all: RawSprint[]): (Sprint & { path: string })[] {
  const current = currentSprint(all);
  const paths = all.map((s) => s.path);
  const listed = (when: Sprint['when'], from: RawSprint[]) =>
    from.map(({ id, path }) => ({ id, name: nameAmong(path, paths), when, path }));
  const others = all.filter((s) => s !== current);
  const isPast = (s: RawSprint) => s.attributes.timeFrame === 'past';
  return [
    ...listed('current', current ? [current] : []),
    ...listed('future', others.filter((s) => !isPast(s)).sort(soonestFirst)),
    ...listed('past', others.filter(isPast).sort(latestFirst)),
  ];
}

export function areaTokens(root: RawArea): Map<string, string> {
  const tokens = new Map<string, string>();
  const add = ({ identifier, name, children = [] }: RawArea, path: string[], above: string[]) => {
    const here = [...path, name];
    const identifiers = [...above, identifier];
    tokens.set(here.join('\\'), areaToken(identifiers));
    for (const child of children) add(child, here, identifiers);
  };
  add(root, [], []);
  return tokens;
}

export type Phase = RawColumn['columnType'];

/** A state that columns of several phases share belongs to the middle of the board, which is loaded in full. */
function statesOf(board: RawBoard, phase: Phase): Map<string, Set<string>> {
  const states = new Map<string, Set<string>>();
  for (const column of board.columns) {
    if (column.columnType !== phase) continue;
    for (const [type, state] of Object.entries(column.stateMappings))
      states.set(type, (states.get(type) ?? new Set()).add(state));
  }
  if (phase === 'inProgress') return states;
  for (const [type, middle] of statesOf(board, 'inProgress'))
    for (const state of middle) states.get(type)?.delete(state);
  return states;
}

/** The phases whose tickets a column can hold, which are not always those of the column itself. */
export function phasesOf(board: RawBoard, column: RawColumn): Phase[] {
  const middle = statesOf(board, 'inProgress');
  const found = Object.entries(column.stateMappings).map(([type, state]) =>
    middle.get(type)?.has(state) ? 'inProgress' : column.columnType,
  );
  return [...new Set(found)];
}

function inStates(board: RawBoard, phase: Phase) {
  const parts = [...statesOf(board, phase)]
    .filter(([, states]) => states.size > 0)
    .map(
      ([type, states]) =>
        `([System.WorkItemType] = ${quoted(type)} AND [System.State] IN (${[...states].map(quoted).join(', ')}))`,
    );
  return parts.length > 0 ? `(${parts.join(' OR ')})` : null;
}

export type Search = {
  order: string | null;
  sprint: string;
  /** Of the last column: what changed recently, what did not, or both. */
  age?: 'recent' | 'old' | 'any';
  also?: string[];
  backwards?: boolean;
};

export const ASSIGNED_TO_ME = '[System.AssignedTo] = @me';

export function boardQuery(
  board: RawBoard,
  areas: RawAreas,
  phase: Phase,
  { order, sprint, age = 'recent', also = [], backwards = false }: Search,
): string | null {
  const states = inStates(board, phase);
  if (!states || areas.values.length === 0) return null;
  const done = phase === 'outgoing';
  const where = [
    '[System.TeamProject] = @project',
    inAreas(areas),
    states,
    ...(sprint ? [`[System.IterationPath] = ${quoted(sprint)}`] : []),
    ...(done && !sprint && age !== 'any'
      ? [`[System.ChangedDate] ${age === 'recent' ? '>=' : '<'} @today - ${RECENT_DAYS}`]
      : []),
    ...also,
  ];
  const by = done ? '[System.ChangedDate] DESC' : `[${order ?? 'System.Id'}] ${backwards ? 'DESC' : 'ASC'}`;
  return `SELECT [System.Id] FROM WorkItems WHERE ${where.join(' AND ')} ORDER BY ${by}`;
}

/**
 * The query names only letters and digits of the text: how WIQL reads the other characters is not documented, so
 * those are left to whoever compares the titles that come back.
 */
function partsOf(text: string): string[] {
  const parts = new Set(text.normalize('NFC').match(/[\p{L}\p{M}\p{N}]+/gu));
  return [...parts].sort((a, b) => b.length - a.length).slice(0, TITLE_PARTS);
}
const inTitle = (part: string) => `[System.Title] CONTAINS ${quoted(part)}`;
export const titleHas = (text: string) => partsOf(text).map(inTitle);

/** `people` are named as queries name them, and null when one of them has no such name. */
export type Narrowing = { people: string[] | null; types: string[]; tags: string[]; text: string };

/** A query takes a tag that starts with @ for a macro, and times out with 25 tags or more. */
const canAskFor = (tags: string[]) => tags.length < 25 && !tags.some((tag) => tag.startsWith('@'));

/** What a query cannot say is left out, so that it finds too much rather than too little. */
export function narrowedTo({ people, types, tags, text }: Narrowing, board: RawBoard): string[] {
  const anyOf = (tests: string[]) => (tests.length > 0 ? [`(${tests.join(' OR ')})`] : []);
  const onBoard = [...new Set(board.columns.flatMap((c) => Object.keys(c.stateMappings)))];
  const ofTypes = (names: string[]) =>
    names.length > 0 ? [`[System.WorkItemType] IN (${names.map(quoted).join(', ')})`] : [];
  return [
    ...anyOf((people ?? []).map((name) => `[System.AssignedTo] = ${name}`)),
    ...ofTypes(types),
    ...anyOf(canAskFor(tags) ? tags.map((tag) => `[System.Tags] CONTAINS ${quoted(tag)}`) : []),
    ...partsOf(text).flatMap((part) =>
      anyOf([
        inTitle(part),
        `[System.AssignedTo] CONTAINS ${quoted(part)}`,
        ...ofTypes(onBoard.filter((type) => fold(type).includes(fold(part)))),
        ...(/^\d{1,9}$/.test(part) ? [`[System.Id] = ${Number(part)}`] : []),
      ]),
    ),
  ];
}

export const inStatesNamed = (names: string[], not: '' | 'NOT ' = '') =>
  `[System.State] ${not}IN (${names.map(quoted).join(', ')})`;

export const itemsQuery = (where: string[]) =>
  `SELECT [System.Id] FROM WorkItems WHERE ${['[System.TeamProject] = @project', ...where].join(' AND ')} ORDER BY [System.ChangedDate] DESC`;

export function ticketQuery(id: number, board: RawBoard, areas: RawAreas): string | null {
  const types = new Set(board.columns.flatMap((c) => Object.keys(c.stateMappings)));
  if (types.size === 0 || areas.values.length === 0) return null;
  const where = [
    `[System.Id] = ${id}`,
    '[System.TeamProject] = @project',
    inAreas(areas),
    `[System.WorkItemType] IN (${[...types].map(quoted).join(', ')})`,
  ];
  return `SELECT [System.Id] FROM WorkItems WHERE ${where.join(' AND ')} ORDER BY [System.Id] ASC`;
}

export const boardFields = (board: RawBoard, order: string | null) => [
  'System.Title',
  'System.WorkItemType',
  'System.State',
  'System.AssignedTo',
  'System.Tags',
  'System.ChangedDate',
  'System.AreaPath',
  board.fields.columnField.referenceName,
  board.fields.rowField.referenceName,
  board.fields.doneField.referenceName,
  ...(order ? [order] : []),
];

type Place = { column: RawColumn; lane: string; done: boolean };

export function placeOf(item: RawWorkItem, board: RawBoard): Place | null {
  const { columnField, rowField, doneField } = board.fields;
  const name = item.fields[columnField.referenceName];
  const column = board.columns.find((c) => c.name === name);
  if (!column) return null;
  return {
    column,
    lane: field(item, rowField.referenceName),
    done: item.fields[doneField.referenceName] === true,
  };
}

function placeByState(item: RawWorkItem, board: RawBoard): Place | null {
  const type = field(item, 'System.WorkItemType');
  const state = field(item, 'System.State');
  const column = board.columns.find((c) => c.stateMappings[type] === state);
  return column ? { column, lane: '', done: false } : null;
}

export const isPlaced = (item: RawWorkItem, board: RawBoard) =>
  (item.fields[board.fields.columnField.referenceName] === undefined ? placeByState : placeOf)(
    item,
    board,
  ) !== null;

const half = (place: Place) => (place.done ? 'Done' : 'Doing');

export function placeName(place: Place): string {
  return place.column.isSplit ? `${place.column.name} · ${half(place)}` : place.column.name;
}

const byChange = (a: RawWorkItem, b: RawWorkItem) =>
  field(b, 'System.ChangedDate').localeCompare(field(a, 'System.ChangedDate'));

type Row = Lane & { value: string };

export function lanesOf({ rows = [] }: RawBoard): Row[] {
  if (rows.length === 0) return [{ id: '', name: '', value: '' }];
  return rows.map(({ id, name }) => ({ id, name: name || 'Default lane', value: name ?? '' }));
}

export const laneOf = (value: string, lanes: Row[]) =>
  lanes.find((l) => l.value === value) ?? usualLane(lanes);

export function boardColumns(
  board: RawBoard,
  items: RawWorkItem[],
  types: Types,
  { order, more }: { order: string | null; more: Set<Phase> },
): Board['columns'] {
  // The fields of a board exist only on the tickets that are on it, unless the board has just been made.
  const placed = items.some((item) => placeOf(item, board)) ? placeOf : placeByState;
  const held = new Map<string, { item: RawWorkItem; place: Place }[]>(board.columns.map((c) => [c.id, []]));
  for (const item of items) {
    const place = placed(item, board);
    if (place) held.get(place.column.id)?.push({ item, place });
  }
  const rank = (item: RawWorkItem) => {
    const value = order ? item.fields[order] : null;
    return typeof value === 'number' ? value : null;
  };
  const lanes = lanesOf(board);
  return board.columns.map((column) => {
    const latestFirst = column.columnType === 'outgoing';
    const cards = (held.get(column.id) ?? []).map(({ item, place }) => {
      const { id, title, type } = ticketRef(item, types);
      return {
        item,
        place,
        card: {
          ...{ id, rev: item.rev, title, type },
          assignee: assignee(item),
          tags: tagsOf(item),
          order: rank(item),
        },
      };
    });
    cards.sort((a, b) => (latestFirst ? byChange(a.item, b.item) : byOrder(a.card, b.card)));
    const split = column.isSplit === true;
    return {
      id: column.id,
      name: column.name,
      split,
      latestFirst,
      types: Object.keys(column.stateMappings).filter((type) => column.stateMappings[type]),
      more: phasesOf(board, column).some((phase) => more.has(phase)),
      groups: arranged({ split }, lanes, (lane, done) =>
        cards
          .filter(({ place }) => laneOf(place.lane, lanes)?.id === lane && (!split || place.done === done))
          .map(({ card }) => card),
      ),
    };
  });
}
