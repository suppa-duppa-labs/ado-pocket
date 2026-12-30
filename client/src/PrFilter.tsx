import type { Person, PrStatus } from '../../shared/types';
import { chosenLabel, type FilterItem, FilterMenu, tagList } from './FilterMenu';
import { hasTag, type PrFilter, toggled, usefulFor } from './narrow';
import { type SpacePrefs, useSpacePrefs } from './prefs';
import { useSpace } from './space';
import { Avatar } from './ui/bits';

const groups: { id: PrFilter; label: string }[][] = [
  [
    { id: 'ready', label: 'Hide drafts' },
    { id: 'drafts', label: 'Only drafts' },
  ],
  [
    { id: 'approved', label: 'Approved' },
    { id: 'problems', label: 'Failed checks or conflicts' },
    { id: 'comments', label: 'Open comments' },
    { id: 'unread', label: 'Unread' },
  ],
];
const orders: { id: SpacePrefs['prOrder']; label: string }[] = [
  { id: 'newest', label: 'Newest first' },
  { id: 'activity', label: 'Latest activity first' },
];

export const cleared = { prFilters: [], prAuthor: null, prReviewer: null, prTags: [] };

type Props = {
  status: PrStatus;
  authors: Person[];
  reviewers: Person[];
  tags: string[];
};

export function PrFilterMenu({ status, authors, reviewers, tags }: Props) {
  const { prefs } = useSpace();
  const { prFilters, prAuthor, prReviewer, prTags, prOrder } = useSpacePrefs();
  const chosen = tags.filter((tag) => hasTag(prTags, tag));
  const on =
    usefulFor(status, prFilters).length +
    (prAuthor ? 1 : 0) +
    (prReviewer ? 1 : 0) +
    (chosen.length > 0 ? 1 : 0);
  const items: FilterItem[] = [
    { label: 'All pull requests', checked: on === 0, onSelect: () => prefs.set(cleared) },
    ...groups.flatMap((group): FilterItem[] => {
      const offered = group.filter(({ id }) => usefulFor(status, [id]).length > 0);
      if (offered.length === 0) return [];
      return [
        'divider',
        ...offered.map(({ id, label }) => ({
          label,
          checked: prFilters.includes(id),
          staysOpen: true,
          onSelect: () => prefs.set({ prFilters: toggled(prFilters, id) }),
        })),
      ];
    }),
    'divider',
    {
      label: prAuthor ? `Author: ${prAuthor.name}` : 'Author…',
      checked: prAuthor !== null,
      list: {
        title: 'Author',
        name: 'authors',
        any: { label: 'Anyone', checked: !prAuthor, onSelect: () => prefs.set({ prAuthor: null }) },
        choices: authors.map((a) => ({
          key: a.id,
          label: a.name,
          icon: <Avatar person={a} size={20} />,
          checked: a.id === prAuthor?.id,
          onSelect: () => prefs.set({ prAuthor: a }),
        })),
      },
    },
    {
      label: prReviewer ? `Reviewer: ${prReviewer.name}` : 'Reviewer…',
      checked: prReviewer !== null,
      list: {
        title: 'Reviewer',
        name: 'reviewers',
        any: { label: 'Anyone', checked: !prReviewer, onSelect: () => prefs.set({ prReviewer: null }) },
        choices: reviewers.map((r) => ({
          key: r.id,
          label: r.name,
          checked: r.id === prReviewer?.id,
          onSelect: () => prefs.set({ prReviewer: r }),
        })),
      },
    },
  ];
  if (tags.length > 0) {
    items.push({
      label: chosenLabel(chosen, ['Tag', 'Tags', 'tags']),
      checked: chosen.length > 0,
      list: tagList(tags, prTags, (prTags) => prefs.set({ prTags })),
    });
  }
  if (status === 'active') {
    items.push(
      'divider',
      ...orders.map(({ id, label }) => ({
        label,
        checked: prOrder === id,
        onSelect: () => prefs.set({ prOrder: id }),
      })),
    );
  }
  return <FilterMenu on={on} items={items} />;
}
