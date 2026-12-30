import type { QueryClient } from '@tanstack/react-query';
import { useMemo, useSyncExternalStore } from 'react';
import type { Board, MovedTicket, Ticket, TicketMove } from '../../../shared/types';
import type { History } from '../history';
import type { Call } from '../request';
import { useSpace } from '../space';
import { toast } from '../ui/Toast';
import { gliding } from './glide';
import { find, type Place, put } from './places';

/** A move this app made. It stands until the board that comes from the server has the ticket at `rev` or later. */
type Move = { team: string; level: string; place: Place; rev: number | null };
/** The revision at which this app left a ticket. Moves share one until somebody else changes the ticket in between. */
type Hold = { rev: number };

export function withMoves(board: Board, made: ReadonlyMap<number, Move>): Board {
  let now = board;
  for (const [id, { team, level, place, rev }] of made) {
    if (team !== board.team || level !== board.level) continue;
    const card = find(board.columns, id)?.card;
    if (card && (rev === null || card.rev < rev)) now = put(now, id, place);
  }
  return now;
}

const nameOf = (board: Board, { column, done }: Place) => {
  const found = board.columns.find((c) => c.id === column);
  return found?.split ? `${found.name} · ${done ? 'Done' : 'Doing'}` : (found?.name ?? '');
};

export type Moves = ReturnType<typeof createMoves>;

/** The moves made in one space, which has the only tickets with these numbers. */
export function createMoves(call: Call, queryClient: QueryClient, history: History) {
  let moves: ReadonlyMap<number, Move> = new Map();
  const sent = new Map<number, Promise<MovedTicket>>();
  const holds = new Map<number, Hold>();
  const listeners = new Set<() => void>();

  function set(id: number, move: Move | null) {
    const next = new Map(moves);
    if (move) next.set(id, move);
    else next.delete(id);
    moves = next;
    gliding(() => {
      for (const fn of listeners) fn();
    });
  }

  const subscribe = (fn: () => void) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  };

  async function send(
    { team, level }: Pick<Board, 'team' | 'level'>,
    id: number,
    place: Place,
    known: number,
    between: MovedTicket['from'] = { after: place.after, before: place.before },
  ): Promise<MovedTicket> {
    const mine: Move = { team, level, place, rev: null };
    const earlier = sent.get(id);
    set(id, mine);
    const isLatest = () => moves.get(id) === mine;
    const job = (async () => {
      try {
        const rev = earlier ? (await earlier).rev : known;
        const body: TicketMove = { team, level, ...place, ...between, rev };
        const moved = await call<MovedTicket>('POST', `/tickets/${id}/move`, body);
        const held = holds.get(id);
        if (held?.rev === rev) held.rev = moved.rev;
        else holds.set(id, { rev: moved.rev });
        if (isLatest())
          set(id, {
            ...mine,
            rev: moved.rev,
            ...(moved.unordered !== null && { place: { ...place, after: null, before: null } }),
          });
        return moved;
      } catch (e) {
        if (isLatest()) set(id, null);
        throw e;
      }
    })();
    sent.set(id, job);
    try {
      return await job;
    } finally {
      if (sent.get(id) === job) sent.delete(id);
      queryClient.invalidateQueries({ queryKey: ['board'] });
      queryClient.invalidateQueries({ queryKey: ['ticket', id] });
    }
  }

  async function moveTicket(board: Board, id: number, place: Place) {
    const from = find(board.columns, id);
    if (!from) return;
    const known = Math.max(from.card.rev, moves.get(id)?.rev ?? 0);
    const key = `move/${id}`;
    const names = { back: nameOf(board, from.place), on: nameOf(board, place) };
    let hold: Hold | undefined;
    let beside: MovedTicket['from'];
    toast.dismiss();
    const work = send(board, id, place, known);
    const go = async (back: boolean) => {
      const moved = await send(board, id, back ? from.place : place, hold?.rev ?? known, beside);
      if (moved.unordered !== null) throw new Error(moved.unordered);
      beside = moved.from;
      return back ? `Moved back to ${names.back}` : `Moved to ${names.on}`;
    };
    const entry = history.record(key, { go }, work);
    try {
      const moved = await work;
      hold = holds.get(id);
      beside = moved.from;
      if (moved.unordered === null) toast.success(`Moved to ${names.on}`, history.offer(key));
      else {
        entry.what = { lasting: 'That move' };
        toast.error(moved.unordered);
      }
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  /** To be called after this app changed a ticket in another way than by moving it. */
  async function own(id: number) {
    const held = holds.get(id);
    if (!held) return;
    const before = held.rev;
    const ticket = await call<Ticket>('GET', `/tickets/${id}`).catch(() => null);
    if (held.rev === before && ticket?.rev === before + 1) held.rev = ticket.rev;
  }

  return { subscribe, made: () => moves, moveTicket, own };
}

export function useMoved(board: Board | undefined): Board | undefined {
  const { moves } = useSpace();
  const made = useSyncExternalStore(moves.subscribe, moves.made);
  return useMemo(() => board && withMoves(board, made), [board, made]);
}
