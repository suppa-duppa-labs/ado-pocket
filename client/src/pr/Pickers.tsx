import { PlusIcon } from '@primer/octicons-react';
import { useState } from 'react';
import { fold, matches, workItemIn } from '../../../shared/search';
import type { Person, PrDetail, TicketRef } from '../../../shared/types';
import { useKnownTags, usePeople, usePrAction, useWorkItems } from '../api';
import { TicketState, TypeIcon } from '../board/bits';
import { useKept } from '../turning';
import { Avatar, Bones, Failure } from '../ui/bits';
import { useSettled } from '../ui/hooks';
import { Picker } from '../ui/Picker';

const TYPING_MS = 250;

type PeopleProps = { exclude: Person[]; onClose: () => void; onPick: (p: Person) => unknown };

export function PeopleSheet({ exclude, onClose, onPick }: PeopleProps) {
  const [query, setQuery] = useState('');
  const found = usePeople(query.trim());
  const people = (query.trim().length < 2 ? [] : (found.data ?? [])).filter(
    (p) => !exclude.some((x) => x.id === p.id),
  );
  return (
    <Picker
      title="Add reviewer"
      label="Name"
      text={query}
      onText={setQuery}
      settled={!found.isPlaceholderData}
      choices={people.map((p) => ({
        key: p.id,
        content: (
          <>
            <Avatar person={p} />
            <span>{p.name}</span>
          </>
        ),
        onPick: () => {
          onPick(p);
          return true;
        },
      }))}
      onClose={onClose}
    />
  );
}

const Item = ({ item }: { item: TicketRef }) => (
  <>
    <TypeIcon type={item.type} />
    <span className="picker-item">
      <span className="clamp">{item.title}</span>
      <span className="picker-facts">
        <span>#{item.id}</span>
        <TicketState state={item.state} />
      </span>
    </span>
  </>
);

type Props = { pr: PrDetail; onClose: () => void };

export function WorkItemSheet({ pr, onClose }: Props) {
  const act = usePrAction(pr.id);
  const [text, setText] = useKept(`link/${pr.id}`, '');
  const typed = text.trim();
  const wanted = useSettled(typed, TYPING_MS);
  const found = useWorkItems(pr.id, wanted);
  const settled = wanted === typed && !found.isPlaceholderData && !found.isPending;
  const link = (id: number) => () => act('PUT', `/work-items/${id}`);
  const number = workItemIn(typed);
  const items = (found.data ?? []).filter((t) => !pr.workItems.some((w) => w.id === t.id));
  const choices = items.map((item) => ({
    key: `${item.id}`,
    content: <Item item={item} />,
    onPick: link(item.id),
  }));
  if (found.isError && number) {
    choices.splice(0, choices.length, {
      key: `${number}`,
      content: <span>#{number}</span>,
      onPick: link(number),
    });
  }
  return (
    <Picker
      title="Link work item"
      label="Title or number"
      size="medium"
      text={text}
      onText={setText}
      settled={settled}
      choices={choices}
      first={number ? `${number}` : undefined}
      onClose={onClose}
    >
      {found.isPending && <Bones />}
      {found.isError && settled && <Failure error={found.error} onRetry={found.refetch} />}
      {found.isSuccess && settled && items.length === 0 && (
        <p className="empty">{typed ? 'No work items match' : 'No work items'}</p>
      )}
    </Picker>
  );
}

export function TagSheet({ pr, onClose }: Props) {
  const act = usePrAction(pr.id);
  const [text, setText] = useKept(`tag/${pr.id}`, '');
  const known = useKnownTags();
  const name = text.trim();
  const has = (tags: string[]) => tags.some((tag) => fold(tag) === fold(name));
  const add = (tag: string) => () => act('POST', '/labels', { name: tag });
  const free = (known.data ?? []).filter((tag) => !pr.labels.some((l) => fold(l) === fold(tag)));
  const choices = free
    .filter((tag) => matches(name, tag))
    .sort((a, b) => Number(fold(b) === fold(name)) - Number(fold(a) === fold(name)))
    .map((tag) => ({ key: tag, content: <span>{tag}</span>, onPick: add(tag) }));
  if (name && !has(free) && !has(pr.labels)) {
    choices.push({
      key: 'new',
      content: (
        <>
          <PlusIcon />
          <span>New tag “{name}”</span>
        </>
      ),
      onPick: add(name),
    });
  }
  return (
    <Picker
      title="Add tag"
      label="Tag"
      text={text}
      onText={setText}
      settled={!known.isPending}
      choices={choices}
      first={name ? choices[0]?.key : undefined}
      onClose={onClose}
    >
      {known.isPending && <Bones rows={4} />}
      {known.isError && !known.data && <Failure error={known.error} onRetry={known.refetch} />}
      {known.data && choices.length === 0 && <p className="empty">{name ? 'No tags match' : 'No tags'}</p>}
    </Picker>
  );
}
