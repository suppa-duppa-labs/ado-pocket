import { expect, test } from 'bun:test';
import {
  type Chosen,
  choicesOn,
  chosenOn,
  cleared,
  countOn,
  fits,
  isMineOnly,
  toggledPerson,
  UNASSIGNED,
} from '../client/src/board/filter';
import type { Board, Card, Person } from '../shared/types';

const me = { id: 'sam', name: 'Sam Reid' };
const ana = { id: 'ana', name: 'Ana Torres' };
const lee = { id: 'lee', name: 'Lee Park' };

const card = (id: number, type: string, assignee: Person | null, tags: string[] = []) =>
  ({ id, type: { name: type, icon: 'bug', color: '' }, assignee, tags }) as unknown as Card;
const cards = [
  card(1, 'Bug', lee, ['Phone']),
  card(2, 'Story', ana, ['phone', 'S2']),
  card(3, 'Story', null, ['S10']),
  card(4, 'Bug', me),
];
const boardOf = (types: string[], cards: Card[]) => ({ columns: [{ types, groups: [{ cards }] }] }) as Board;
const board = boardOf(['Story', 'Bug', 'Issue'], cards);
const none: Chosen = { people: [], types: [], tags: [] };
const left = (chosen: Partial<Chosen>) =>
  cards.filter((c) => fits(c, { ...none, ...chosen })).map((c) => c.id);

test('any of the people, types and tags will do, and all three apply together', () => {
  expect(left({})).toEqual([1, 2, 3, 4]);
  expect(left({ people: [ana, UNASSIGNED] })).toEqual([2, 3]);
  expect(left({ types: ['Bug'] })).toEqual([1, 4]);
  expect(left({ tags: ['PHONE', 's10'] })).toEqual([1, 2, 3]);
  expect(left({ types: ['Story'], tags: ['Phone'] })).toEqual([2]);
});

test('offers the people with tickets after the user, and whoever is chosen without one', () => {
  const names = (b: Board, people: Person[] = []) =>
    choicesOn(b, { ...none, people }, me).people.map((p) => p.name);
  expect(names(board)).toEqual(['Sam Reid', 'Unassigned', 'Ana Torres', 'Lee Park']);
  expect(names(boardOf(['Bug'], []))).toEqual(['Sam Reid']);
  expect(names(boardOf(['Bug'], []), [lee, UNASSIGNED])).toEqual(['Sam Reid', 'Unassigned', 'Lee Park']);
});

test('offers types only when they tell tickets apart, and tags once however they are written', () => {
  expect(choicesOn(board, none, me)).toMatchObject({ types: ['Story', 'Bug'], tags: ['Phone', 'S2', 'S10'] });
  const bugs = boardOf(['Story', 'Bug'], [card(1, 'Bug', me)]);
  expect(choicesOn(bugs, none, me)).toMatchObject({ types: [], tags: [] });
  expect(choicesOn(bugs, { ...none, types: ['Story'] }, me).types).toEqual(['Story', 'Bug']);
});

test('a type of another level of the backlog does not empty the board, and is back on its own', () => {
  const saved = { ...cleared, boardTypes: ['Bug'] };
  expect(countOn(chosenOn(boardOf(['Epic'], []), saved, me))).toBe(0);
  expect(chosenOn(board, saved, me).types).toEqual(['Bug']);
});

test('only the user is Mine, and choosing someone else as well is not', () => {
  const mine = { ...cleared, boardMine: true };
  expect(isMineOnly(chosenOn(board, mine, me), me)).toBe(true);
  const both = { ...mine, ...toggledPerson(mine, ana, me) };
  expect(chosenOn(board, both, me).people).toEqual([me, ana]);
  expect(isMineOnly(chosenOn(board, both, me), me)).toBe(false);
  expect(toggledPerson(both, me, me)).toEqual({ boardMine: false });
  expect(toggledPerson(both, ana, me)).toEqual({ boardPeople: [] });
});
