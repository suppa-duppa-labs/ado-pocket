import { byOrder } from '../../shared/board';
import type { Board, Card, MovedTicket, TicketMove } from '../../shared/types';
import type { RawBoard, RawColumn, RawWorkItem } from './ado';
import { field, laneOf, lanesOf, placeOf } from './map';

/** `above` and `below` are next to the place in the whole backlog, `previous` and `next` in its own column. */
type Neighbours = Partial<Record<'self' | 'above' | 'below' | 'previous' | 'next', Card>>;

const ranked = (columns: Board['columns']) =>
  columns.flatMap((c) => c.groups.flatMap((g) => g.cards)).sort(byOrder);

export function besides(columns: Board['columns'], id: number): MovedTicket['from'] {
  const all = ranked(columns);
  const at = all.findIndex((c) => c.id === id);
  return { after: all[at - 1]?.id ?? null, before: all[at + 1]?.id ?? null };
}

/** Rank is one order across all columns, so a ticket lands right after the one above it, ahead of other columns. */
export function neighbours(columns: Board['columns'], id: number, to: TicketMove): Neighbours | null {
  const column = columns.find((c) => c.id === to.column);
  if (!column || column.latestFirst) return null;
  const all = ranked(columns);
  const others = all.filter((c) => c.id !== id);
  const group = column.groups.find((g) => g.lane === to.lane && g.done === to.done);
  const inGroup = (group?.cards ?? []).filter((c) => c.id !== id);
  const self = all.find((c) => c.id === id);
  const after = others.findIndex((c) => c.id === to.after);
  const beside = after >= 0 ? after : others.findIndex((c) => c.id === to.before);
  if (beside < 0) return null;
  const below = after >= 0 ? beside + 1 : beside;
  const known = inGroup.indexOf(others[beside] as Card);
  const next = after >= 0 ? known + 1 : known;
  const around = { above: others[below - 1], below: others[below] };
  // Where a column goes on past what is known of it, the end of the group is not the end of the column.
  const unknown = column.more ? around : { above: undefined, below: undefined };
  return {
    self,
    ...around,
    ...(known >= 0 && {
      previous: inGroup[next - 1] ?? unknown.above,
      next: inGroup[next] ?? unknown.below,
    }),
  };
}

/** `unranked` when only Azure DevOps can make room, because the ticket above has no rank or the same as the next. */
export function rankBetween({ self, above, below, previous, next }: Neighbours): number | 'unranked' | null {
  const own = self?.order ?? null;
  const from = previous ? (previous.order ?? Number.POSITIVE_INFINITY) : Number.NEGATIVE_INFINITY;
  const to = next?.order ?? Number.POSITIVE_INFINITY;
  if ((previous || next) && own !== null && from < own && own < to) return null;
  const low = above ? above.order : Number.NEGATIVE_INFINITY;
  const high = below?.order ?? Number.POSITIVE_INFINITY;
  if (low === null) return 'unranked';
  const rank = between(low, high);
  return low < rank && rank < high ? rank : 'unranked';
}

function between(low: number, high: number): number {
  if (high === Number.POSITIVE_INFINITY) return low === Number.NEGATIVE_INFINITY ? 1 : low + 1;
  if (low === Number.NEGATIVE_INFINITY) return high > 0 ? high / 2 : high - 1;
  return low + (high - low) / 2;
}

type Target = { column: RawColumn; lane: ReturnType<typeof lanesOf>[number]; done: boolean };

export function changesFor(item: RawWorkItem, board: RawBoard, { column, lane, done }: Target) {
  const { columnField, rowField, doneField } = board.fields;
  const changes: { field: string; value: unknown }[] = [];
  const set = (name: string, value: unknown) => changes.push({ field: name, value });
  if (placeOf(item, board)?.column !== column) {
    const state = column.stateMappings[field(item, 'System.WorkItemType')];
    if (state !== field(item, 'System.State')) set('System.State', state);
    set(columnField.referenceName, column.name);
  }
  if ((item.fields[doneField.referenceName] === true) !== done) set(doneField.referenceName, done);
  if (laneOf(field(item, rowField.referenceName), lanesOf(board))?.id !== lane.id)
    set(rowField.referenceName, lane.value);
  return changes;
}
