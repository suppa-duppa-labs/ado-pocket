import type { Board, Person } from '../../../shared/types';
import { type FilterItem, FilterMenu, tagList } from '../FilterMenu';
import { chosenLabel } from '../narrow';
import { useSpacePrefs } from '../prefs';
import { useSpace } from '../space';
import { type Chosen, choicesOn, cleared, countOn, toggledPerson } from './filter';

type Props = { board: Board | undefined; chosen: Chosen; me: Person };

export function BoardFilterMenu({ board, chosen, me }: Props) {
  const { prefs } = useSpace();
  const saved = useSpacePrefs();
  const { boardTypes, boardTags } = saved;
  const { people, types, tags } = choicesOn(board, chosen, me);
  const on = countOn(chosen);
  const items: FilterItem[] = [
    { label: 'All tickets', checked: on === 0, onSelect: () => prefs.set(cleared) },
    'divider',
  ];
  if (types.length > 0) {
    items.push(
      ...types.map((type) => ({
        label: type,
        checked: boardTypes.includes(type),
        staysOpen: true,
        onSelect: () =>
          prefs.set({
            boardTypes: boardTypes.includes(type)
              ? boardTypes.filter((t) => t !== type)
              : [...boardTypes, type],
          }),
      })),
      'divider',
    );
  }
  items.push({
    label: chosenLabel(
      chosen.people.map((p) => p.name),
      ['Assigned to', 'Assigned to', 'people'],
    ),
    checked: chosen.people.length > 0,
    list: {
      title: 'Assigned to',
      name: 'people',
      any: {
        label: 'Anyone',
        checked: chosen.people.length === 0,
        onSelect: () => prefs.set({ boardMine: false, boardPeople: [] }),
      },
      choices: people.map((person) => ({
        key: person.id,
        label: person.name,
        checked: chosen.people.some((p) => p.id === person.id),
        staysOpen: true,
        onSelect: () => prefs.set(toggledPerson(saved, person, me)),
      })),
    },
  });
  if (tags.length > 0) {
    items.push({
      label: chosenLabel(chosen.tags, ['Tag', 'Tags', 'tags']),
      checked: chosen.tags.length > 0,
      list: tagList(tags, boardTags, (boardTags) => prefs.set({ boardTags })),
    });
  }
  return <FilterMenu on={on} items={items} />;
}
