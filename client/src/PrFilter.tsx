import type { Person, PrStatus } from '../../shared/types';
import { type FilterItem, FilterMenu } from './FilterMenu';
import {
  chosenLabel,
  hasPerson,
  hasTag,
  type PrFilter,
  toggled,
  toggledPerson,
  toggledTag,
  usefulFor,
  usefulTags,
  withoutPerson,
  withoutTag,
} from './narrow';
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

export const cleared = {
  prFilters: [],
  prAuthor: null,
  prReviewer: null,
  prTags: [],
  prNotAuthors: [],
  prNotReviewers: [],
  prNotTags: [],
};

const peopleLabel = ([one, many]: [string, string], shown: Person | null, excluded: Person[]) =>
  shown || excluded.length > 0
    ? chosenLabel(
        shown ? [shown.name] : [],
        [one, many, many],
        excluded.map(({ name }) => name),
      )
    : `${one}…`;

type Props = {
  status: PrStatus;
  authors: Person[];
  reviewers: Person[];
  tags: string[];
};

export function PrFilterMenu({ status, authors, reviewers, tags }: Props) {
  const { prefs } = useSpace();
  const { prFilters, prAuthor, prReviewer, prTags, prNotAuthors, prNotReviewers, prNotTags, prOrder } =
    useSpacePrefs();
  const chosen = tags.filter((tag) => hasTag(usefulTags(status, prTags), tag));
  const excluded = tags.filter((tag) => hasTag(prNotTags, tag));
  const on =
    usefulFor(status, prFilters).length +
    (prAuthor || prNotAuthors.length > 0 ? 1 : 0) +
    (prReviewer || prNotReviewers.length > 0 ? 1 : 0) +
    (chosen.length + excluded.length > 0 ? 1 : 0);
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
      label: peopleLabel(['Author', 'Authors'], prAuthor, prNotAuthors),
      checked: prAuthor !== null || prNotAuthors.length > 0,
      list: {
        title: 'Author',
        name: 'authors',
        any: {
          label: 'Anyone',
          checked: !prAuthor && prNotAuthors.length === 0,
          onSelect: () => prefs.set({ prAuthor: null, prNotAuthors: [] }),
        },
        choices: authors.map((a) => ({
          key: a.id,
          label: a.name,
          icon: <Avatar person={a} size={20} />,
          checked: a.id === prAuthor?.id,
          onSelect: () => prefs.set({ prAuthor: a, prNotAuthors: withoutPerson(prNotAuthors, a) }),
          exclusion: {
            on: hasPerson(prNotAuthors, a),
            onToggle: () =>
              prefs.set({
                prAuthor: a.id === prAuthor?.id ? null : prAuthor,
                prNotAuthors: toggledPerson(prNotAuthors, a),
              }),
          },
        })),
      },
    },
    {
      label: peopleLabel(['Reviewer', 'Reviewers'], prReviewer, prNotReviewers),
      checked: prReviewer !== null || prNotReviewers.length > 0,
      list: {
        title: 'Reviewer',
        name: 'reviewers',
        any: {
          label: 'Anyone',
          checked: !prReviewer && prNotReviewers.length === 0,
          onSelect: () => prefs.set({ prReviewer: null, prNotReviewers: [] }),
        },
        choices: reviewers.map((r) => ({
          key: r.id,
          label: r.name,
          checked: r.id === prReviewer?.id,
          onSelect: () => prefs.set({ prReviewer: r, prNotReviewers: withoutPerson(prNotReviewers, r) }),
          exclusion: {
            on: hasPerson(prNotReviewers, r),
            onToggle: () =>
              prefs.set({
                prReviewer: r.id === prReviewer?.id ? null : prReviewer,
                prNotReviewers: toggledPerson(prNotReviewers, r),
              }),
          },
        })),
      },
    },
  ];
  if (tags.length > 0) {
    items.push({
      label: chosenLabel(chosen, ['Tag', 'Tags', 'tags'], excluded),
      checked: chosen.length + excluded.length > 0,
      list: {
        title: 'Tags',
        name: 'tags',
        any: {
          label: 'Any tag',
          checked: chosen.length + excluded.length === 0,
          onSelect: () => prefs.set({ prTags: [], prNotTags: [] }),
        },
        choices: tags.map((tag) => ({
          label: tag,
          checked: hasTag(chosen, tag),
          staysOpen: true,
          onSelect: () =>
            prefs.set({ prTags: toggledTag(prTags, tag), prNotTags: withoutTag(prNotTags, tag) }),
          exclusion: {
            on: hasTag(prNotTags, tag),
            onToggle: () =>
              prefs.set({ prTags: withoutTag(prTags, tag), prNotTags: toggledTag(prNotTags, tag) }),
            only: status !== 'active',
          },
        })),
      },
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
