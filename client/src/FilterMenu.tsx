import { FilterIcon } from '@primer/octicons-react';
import { useRef, useState } from 'react';
import { matches } from '../../shared/search';
import { Search } from './ListFrame';
import { hasTag, toggledTag } from './narrow';
import { usePhone } from './ui/hooks';
import { Menu, type MenuItem, MenuRows, Popover } from './ui/Menu';
import { dismissSheet, Sheet } from './ui/Sheet';

type Choice = Exclude<MenuItem, 'divider'>;
/** What an item of the menu leads to: a list of its own, which can be long. */
type List = { title: string; name: string; any: Choice; choices: Choice[] };
export type FilterItem = MenuItem | { label: string; checked: boolean; list: List };

const MANY = 8;

const isList = (item: FilterItem) => item !== 'divider' && 'list' in item;

/** Names what is chosen, as in `Tag: a`, `Tags: a, b` and `3 tags`. */
export function chosenLabel(chosen: string[], [one, some, many]: [string, string, string]) {
  if (chosen.length === 0) return `${some}…`;
  if (chosen.length > 2) return `${chosen.length} ${many}`;
  return `${chosen.length === 1 ? one : some}: ${chosen.join(', ')}`;
}

export const tagList = (tags: string[], chosen: string[], onChoose: (tags: string[]) => void): List => ({
  title: 'Tags',
  name: 'tags',
  any: { label: 'Any tag', checked: !tags.some((tag) => hasTag(chosen, tag)), onSelect: () => onChoose([]) },
  choices: tags.map((tag) => ({
    label: tag,
    checked: hasTag(chosen, tag),
    staysOpen: true,
    onSelect: () => onChoose(toggledTag(chosen, tag)),
  })),
});

/** `on` is how many filters are on. */
export function FilterMenu({ on, items }: { on: number; items: FilterItem[] }) {
  const [choosing, setChoosing] = useState<string | null>(null);
  const place = useRef<HTMLDivElement>(null);
  const lists = items.flatMap((item) => (isList(item) ? [item.list] : []));
  const list = lists.find(({ name }) => name === choosing);
  return (
    <div ref={place} className="filter-menu" data-on={on > 0 || undefined}>
      <Menu
        title="Filters"
        label={on > 0 ? `Filters, ${on} on` : 'Filters'}
        items={items.map((item) =>
          isList(item)
            ? { label: item.label, checked: item.checked, onSelect: () => setChoosing(item.list.name) }
            : item,
        )}
        className="button icon-only"
      >
        <FilterIcon />
        {on > 0 && <span>{on}</span>}
      </Menu>
      {list && <Choices {...list} anchor={place.current} onClose={() => setChoosing(null)} />}
    </div>
  );
}

type ChoicesProps = List & { anchor: HTMLElement | null; onClose: () => void };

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
