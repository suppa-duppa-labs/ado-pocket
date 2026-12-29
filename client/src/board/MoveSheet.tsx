import type { Board, CardGroup } from '../../../shared/types';
import { useSpace } from '../space';
import { MenuRows } from '../ui/Menu';
import { dismissSheet, Sheet } from '../ui/Sheet';
import { useChosenBoard } from './Board';
import { useMoved } from './moves';
import { accepts, find, inGroup, type Place } from './places';

export function useTicketBoard(id: number): Board | null {
  const board = useMoved(useChosenBoard(true).board);
  return board?.canMove && find(board.columns, id) ? board : null;
}

type Props = { board: Board; id: number; onClose: () => void };

export function MoveSheet({ board, id, onClose }: Props) {
  const { moves } = useSpace();
  const found = find(board.columns, id);
  if (!found) return null;
  const { card, place } = found;
  const go = (to: Partial<Place>) =>
    moves.moveTicket(board, id, { ...place, after: null, before: null, ...to });
  const column = board.columns.find((c) => c.id === place.column);
  const group = column?.groups.find((g) => inGroup(place, column.id, g));
  const places = board.columns
    .filter((c) => accepts(c, card.type))
    .flatMap((c) =>
      (c.split ? [false, true] : [false]).map((done) => ({
        label: c.split ? `${c.name} · ${done ? 'Done' : 'Doing'}` : c.name,
        checked: c.id === place.column && done === place.done,
        onSelect: () => {
          if (c.id !== place.column || done !== place.done) go({ column: c.id, done });
        },
      })),
    );
  return (
    <Sheet title="Move" size="small" onClose={onClose}>
      <MenuRows items={places} onDone={dismissSheet} />
      {board.lanes.length > 1 && (
        <>
          <hr />
          <MenuRows
            items={board.lanes.map((lane) => ({
              label: lane.name,
              checked: lane.id === place.lane,
              onSelect: () => lane.id !== place.lane && go({ lane: lane.id }),
            }))}
            onDone={dismissSheet}
          />
        </>
      )}
      {group && !column?.latestFirst && group.cards.length > 1 && (
        <>
          <hr />
          <MenuRows items={orders(group, id, go)} onDone={dismissSheet} />
        </>
      )}
    </Sheet>
  );
}

function orders({ cards }: CardGroup, id: number, go: (to: Partial<Place>) => void) {
  const at = cards.findIndex((c) => c.id === id);
  const others = cards.filter((c) => c.id !== id);
  const step = (label: string, to: number) => ({
    label,
    staysOpen: true,
    disabled: to < 0 || to > others.length || to === at,
    onSelect: () => go({ after: others[to - 1]?.id ?? null, before: others[to]?.id ?? null }),
  });
  return [
    step('To the top', 0),
    step('Up', at - 1),
    step('Down', at + 1),
    step('To the bottom', others.length),
  ];
}
