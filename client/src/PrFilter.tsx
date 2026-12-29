import { FilterIcon } from '@primer/octicons-react';
import { useRef, useState } from 'react';
import { matches } from '../../shared/search';
import type { Person, PrStatus } from '../../shared/types';
import { Search } from './ListFrame';
import { hasTag, type PrFilter, toggled, toggledTag, usefulFor } from './narrow';
import { type SpacePrefs, useSpacePrefs } from './prefs';
import { useSpace } from './space';
import { usePhone } from './ui/hooks';
import { Menu, type MenuItem, MenuRows, Popover } from './ui/Menu';
import { dismissSheet, Sheet } from './ui/Sheet';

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
const MANY = 8;

const tagsLabel = (chosen: string[]) => {
  if (chosen.length === 0) return 'Tags…';
  if (chosen.length > 2) return `${chosen.length} tags`;
  return `${chosen.length === 1 ? 'Tag' : 'Tags'}: ${chosen.join(', ')}`;
};

export const cleared = { prFilters: [], prReviewer: null, prTags: [] };

type Props = {
  status: PrStatus;
  reviewers: Person[];
  tags: string[];
};

export function PrFilterMenu({ status, reviewers, tags }: Props) {
  const { prefs } = useSpace();
  const { prFilters, prReviewer, prTags, prOrder } = useSpacePrefs();
  const [choosing, setChoosing] = useState<'reviewer' | 'tags' | null>(null);
  const place = useRef<HTMLDivElement>(null);
  const chosen = tags.filter((tag) => hasTag(prTags, tag));
  const on = usefulFor(status, prFilters).length + (prReviewer ? 1 : 0) + (chosen.length > 0 ? 1 : 0);
  const items: MenuItem[] = [
    { label: 'All pull requests', checked: on === 0, onSelect: () => prefs.set(cleared) },
    ...groups.flatMap((group): MenuItem[] => {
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
      label: prReviewer ? `Reviewer: ${prReviewer.name}` : 'Reviewer…',
      checked: prReviewer !== null,
      onSelect: () => setChoosing('reviewer'),
    },
  ];
  if (tags.length > 0) {
    items.push({
      label: tagsLabel(chosen),
      checked: chosen.length > 0,
      onSelect: () => setChoosing('tags'),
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
  const onClose = () => setChoosing(null);
  return (
    <div ref={place} className="pr-filter" data-on={on > 0 || undefined}>
      <Menu
        title="Filters"
        label={on > 0 ? `Filters, ${on} on` : 'Filters'}
        items={items}
        className="button icon-only"
      >
        <FilterIcon />
        {on > 0 && <span>{on}</span>}
      </Menu>
      {choosing === 'reviewer' && (
        <Choices
          title="Reviewer"
          name="reviewers"
          any={{ label: 'Anyone', checked: !prReviewer, onSelect: () => prefs.set({ prReviewer: null }) }}
          choices={reviewers.map((r) => ({
            key: r.id,
            label: r.name,
            checked: r.id === prReviewer?.id,
            onSelect: () => prefs.set({ prReviewer: r }),
          }))}
          {...{ anchor: place.current, onClose }}
        />
      )}
      {choosing === 'tags' && (
        <Choices
          title="Tags"
          name="tags"
          any={{ label: 'Any tag', checked: chosen.length === 0, onSelect: () => prefs.set({ prTags: [] }) }}
          choices={tags.map((tag) => ({
            label: tag,
            checked: hasTag(prTags, tag),
            staysOpen: true,
            onSelect: () => prefs.set({ prTags: toggledTag(prTags, tag) }),
          }))}
          {...{ anchor: place.current, onClose }}
        />
      )}
    </div>
  );
}

type Choice = Exclude<MenuItem, 'divider'>;
type ChoicesProps = {
  title: string;
  name: string;
  any: Choice;
  choices: Choice[];
  anchor: HTMLElement | null;
  onClose: () => void;
};

function Choices({ title, name, any, choices, anchor, onClose }: ChoicesProps) {
  const phone = usePhone();
  const [text, setText] = useState('');
  const items: MenuItem[] = choices.filter(({ label }) => matches(text, label));
  if (text.trim() === '') items.unshift(any, 'divider');
  const content = (
    <div className="choice-menu">
      {choices.length > MANY && <Search name={name} text={text} onText={setText} />}
      <MenuRows items={items} onDone={phone ? dismissSheet : onClose} />
    </div>
  );
  if (!phone) {
    return (
      <Popover anchor={anchor} onClose={onClose}>
        {content}
      </Popover>
    );
  }
  return (
    <Sheet title={title} onClose={onClose}>
      {content}
    </Sheet>
  );
}
