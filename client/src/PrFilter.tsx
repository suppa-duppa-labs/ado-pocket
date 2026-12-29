import { FilterIcon } from '@primer/octicons-react';
import { useRef, useState } from 'react';
import { matches } from '../../shared/search';
import type { Person, PrStatus } from '../../shared/types';
import { Search } from './ListFrame';
import { type PrFilter, toggled, usefulFor } from './narrow';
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

export const cleared = { prFilters: [], prReviewer: null };

type Props = { status: PrStatus; reviewers: Person[] };

export function PrFilterMenu({ status, reviewers }: Props) {
  const { prefs } = useSpace();
  const { prFilters, prReviewer, prOrder } = useSpacePrefs();
  const [choosing, setChoosing] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  const on = usefulFor(status, prFilters).length + (prReviewer ? 1 : 0);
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
      onSelect: () => setChoosing(true),
    },
  ];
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
      {choosing && (
        <ReviewerMenu
          reviewers={reviewers}
          chosen={prReviewer}
          anchor={place.current}
          onClose={() => setChoosing(false)}
        />
      )}
    </div>
  );
}

type ReviewerProps = {
  reviewers: Person[];
  chosen: Person | null;
  anchor: HTMLElement | null;
  onClose: () => void;
};

function ReviewerMenu({ reviewers, chosen, anchor, onClose }: ReviewerProps) {
  const { prefs } = useSpace();
  const phone = usePhone();
  const [text, setText] = useState('');
  const choose = (prReviewer: Person | null) => () => prefs.set({ prReviewer });
  const items: MenuItem[] = reviewers
    .filter((r) => matches(text, r.name))
    .map((r) => ({ label: r.name, checked: r.id === chosen?.id, onSelect: choose(r) }));
  if (text.trim() === '')
    items.unshift({ label: 'Anyone', checked: !chosen, onSelect: choose(null) }, 'divider');
  const content = (
    <div className="reviewer-menu">
      {reviewers.length > MANY && <Search name="reviewers" text={text} onText={setText} />}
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
    <Sheet title="Reviewer" onClose={onClose}>
      {content}
    </Sheet>
  );
}
