import type { Board, Card, Person } from '../../../shared/types';
import { hasTag, peopleIn, tagsIn } from '../narrow';
import type { SpacePrefs } from '../prefs';

export const UNASSIGNED: Person = { id: '', name: 'Unassigned' };
export const cleared = { boardMine: false, boardPeople: [], boardTypes: [], boardTags: [] };

type Saved = Pick<SpacePrefs, keyof typeof cleared>;
export type Chosen = { people: Person[]; types: string[]; tags: string[] };

const cardsOn = (board: Board | undefined) =>
  board?.columns.flatMap((c) => c.groups.flatMap((g) => g.cards)) ?? [];
const typesOf = (board: Board) => [...new Set(board.columns.flatMap((c) => c.types))];
const holderOf = (card: Card) => card.assignee ?? UNASSIGNED;

/** A type that the board cannot hold waits for a board that can: every level of the backlog has its own. */
export function chosenOn(board: Board | undefined, saved: Saved, me: Person): Chosen {
  const others = saved.boardPeople.filter((p) => p.id !== me.id);
  const known = board && typesOf(board);
  return {
    people: saved.boardMine ? [me, ...others] : others,
    types: known ? saved.boardTypes.filter((type) => known.includes(type)) : saved.boardTypes,
    tags: saved.boardTags,
  };
}

export const countOn = (chosen: Chosen) => Object.values(chosen).filter((c) => c.length > 0).length;

export const fits = (card: Card, { people, types, tags }: Chosen) =>
  (people.length === 0 || people.some((p) => p.id === holderOf(card).id)) &&
  (types.length === 0 || types.includes(card.type.name)) &&
  (tags.length === 0 || card.tags.some((tag) => hasTag(tags, tag)));

export const isMineOnly = ({ people }: Chosen, me: Person) => people.length === 1 && people[0]?.id === me.id;

/** What tells the tickets on the board apart, and what is chosen already. */
export function choicesOn(board: Board | undefined, { people, types, tags }: Chosen, me: Person): Chosen {
  const cards = cardsOn(board);
  const [first = me, ...others] = peopleIn(cards.map(holderOf), me, people);
  const isNobody = (p: Person) => p.id === UNASSIGNED.id;
  const found = new Set([...types, ...cards.map((c) => c.type.name)]);
  const offered = board ? typesOf(board).filter((type) => found.has(type)) : [];
  return {
    people: [first, ...others.filter(isNobody), ...others.filter((p) => !isNobody(p))],
    types: offered.length > 1 || types.length > 0 ? offered : [],
    tags: tagsIn(cards, tags),
  };
}

export function toggledPerson({ boardMine, boardPeople }: Saved, person: Person, me: Person): Partial<Saved> {
  if (person.id === me.id) return { boardMine: !boardMine };
  const rest = boardPeople.filter((p) => p.id !== person.id);
  return { boardPeople: rest.length < boardPeople.length ? rest : [...boardPeople, person] };
}
