import { arranged, byOrder } from '../../../shared/board';
import type {
  Board,
  BoardColumn,
  Card,
  CardGroup,
  Lane,
  TicketMove,
  TicketType,
} from '../../../shared/types';

export type Place = Pick<TicketMove, 'column' | 'lane' | 'done' | 'after' | 'before'>;

export const inGroup = (place: Place, column: string, group: CardGroup) =>
  place.column === column && place.lane === group.lane && place.done === group.done;
export const samePlace = (a: Place, b: Place) =>
  a.column === b.column &&
  a.lane === b.lane &&
  a.done === b.done &&
  a.after === b.after &&
  a.before === b.before;
export const accepts = (column: BoardColumn, type: TicketType) => column.types.includes(type.name);

/** Whether a column is known to have no tickets: one that has more to load may still turn out to have some. */
export const isBare = (column: BoardColumn) =>
  !column.more && column.groups.every((g) => g.cards.length === 0);

/** The columns that make room for the others: the bare ones but `open`, unless no column has a ticket. */
export function thinIn(columns: BoardColumn[], open: string | null): string[] {
  if (columns.every(isBare)) return [];
  return columns.filter((c) => isBare(c) && c.id !== open).map((c) => c.id);
}

export function find(columns: BoardColumn[], id: number): { card: Card; place: Place } | null {
  for (const column of columns)
    for (const { lane, done, cards } of column.groups) {
      const at = cards.findIndex((c) => c.id === id);
      const card = cards[at];
      if (card)
        return {
          card,
          place: {
            column: column.id,
            lane,
            done,
            after: cards[at - 1]?.id ?? null,
            before: cards[at + 1]?.id ?? null,
          },
        };
    }
  return null;
}

export function indexIn(column: BoardColumn, others: Card[], card: Card, { after, before }: Place): number {
  if (column.latestFirst) return 0;
  const above = others.findIndex((c) => c.id === after);
  if (above >= 0) return above + 1;
  const below = others.findIndex((c) => c.id === before);
  if (below >= 0) return below;
  const later = others.findIndex((c) => byOrder(card, c) < 0);
  return later < 0 ? others.length : later;
}

const cardsIn = (column: BoardColumn) => (lane: string, done: boolean) =>
  column.groups.find((g) => g.lane === lane && g.done === done)?.cards ?? [];

export const withEveryGroup = (column: BoardColumn, lanes: Lane[]): BoardColumn => ({
  ...column,
  groups: arranged(column, lanes, cardsIn(column), true),
});

export function put(board: Board, id: number, place: Place): Board {
  const found = find(board.columns, id);
  if (!found || !board.columns.some((c) => c.id === place.column)) return board;
  const columns = board.columns.map((column) => {
    if (column.id !== place.column && column.id !== found.place.column) return column;
    const known = cardsIn(column);
    const groups = arranged(column, board.lanes, (lane, done) => {
      const others = known(lane, done).filter((c) => c.id !== id);
      if (column.id !== place.column || lane !== place.lane || done !== place.done) return others;
      return others.toSpliced(indexIn(column, others, found.card, place), 0, found.card);
    });
    return { ...column, groups };
  });
  return { ...board, columns };
}
