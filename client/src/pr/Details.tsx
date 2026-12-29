import { AlertIcon, KebabHorizontalIcon, PlusIcon, SyncIcon, XIcon } from '@primer/octicons-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import type { MergeState, Person, PrDetail } from '../../../shared/types';
import { usePeople, usePrAction, usePrRuns } from '../api';
import { TicketLink } from '../board/bits';
import { StageIcons } from '../pipelines/RunList';
import { paths } from '../router';
import { useKept } from '../turning';
import { Avatar, CheckIconFor, RunIcon, VoteIcon } from '../ui/bits';
import { Link } from '../ui/Link';
import { Menu } from '../ui/Menu';
import { dismissSheet, Sheet } from '../ui/Sheet';

export function Section({
  title,
  onAdd,
  children,
}: {
  title: string;
  onAdd?: () => void;
  children: ReactNode;
}) {
  return (
    <section className="detail">
      <h3>
        {title}
        {onAdd && (
          <button
            type="button"
            className="icon-button small"
            aria-label={`Add to ${title.toLowerCase()}`}
            onClick={onAdd}
          >
            <PlusIcon />
          </button>
        )}
      </h3>
      {children}
    </section>
  );
}

type Adding = 'person' | 'item' | 'label' | null;

function MergeRow({ state, onConflicts }: { state: MergeState; onConflicts: () => void }) {
  if (state === 'conflicts')
    return (
      <li>
        <CheckIconFor state="failed" />
        <button type="button" className="ellipsis" onClick={onConflicts}>
          Conflicts
        </button>
      </li>
    );
  if (state === 'unknown')
    return (
      <li>
        <AlertIcon className="tone-warn" />
        <span className="ellipsis">Could not check for conflicts</span>
      </li>
    );
  return (
    <li>
      <CheckIconFor state={state === 'clean' ? 'passed' : 'running'} />
      <span className="ellipsis">{state === 'clean' ? 'No conflicts' : 'Checking for conflicts'}</span>
    </li>
  );
}

export function Details({ pr, onConflicts }: { pr: PrDetail; onConflicts: () => void }) {
  const act = usePrAction(pr.id);
  const [adding, setAdding] = useKept<Adding>(`adding/${pr.id}`, null);
  const runs = usePrRuns(pr.id).data ?? [];
  const open = pr.status === 'active';
  const close = () => setAdding(null);
  const merge = <MergeRow state={pr.mergeState} onConflicts={onConflicts} />;
  return (
    <aside className="details">
      {open && (
        <Section title="Checks">
          <ul>
            {pr.conflicts && merge}
            {pr.checks.map((c) => (
              <li key={c.id}>
                <CheckIconFor state={c.state} />
                {c.run ? (
                  <Link className="ellipsis" to={paths.run(c.run)} over>
                    {c.name}
                  </Link>
                ) : c.url ? (
                  <a className="ellipsis" href={c.url} target="_blank" rel="noreferrer">
                    {c.name}
                  </a>
                ) : (
                  <span className="ellipsis">{c.name}</span>
                )}
                {c.canRequeue && c.state !== 'running' && (
                  <button
                    type="button"
                    className="icon-button small"
                    aria-label={`Run ${c.name} again`}
                    onClick={() => act('POST', `/checks/${c.id}/requeue`)}
                  >
                    <SyncIcon />
                  </button>
                )}
              </li>
            ))}
            {!pr.conflicts && merge}
          </ul>
        </Section>
      )}
      {runs.length > 0 && (
        <Section title="Pipelines">
          <ul>
            {runs.map((r) => (
              <li key={r.id}>
                <RunIcon state={r.state} />
                <Link className="ellipsis" to={paths.run(r.id)} over>
                  {r.pipeline.name}
                </Link>
                <StageIcons stages={r.stages} />
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section title="Reviewers" onAdd={open && pr.canEdit ? () => setAdding('person') : undefined}>
        <ul>
          {pr.reviewers.map((r) => (
            <li key={r.id}>
              <Avatar person={r} />
              <span className="ellipsis">{r.name}</span>
              {r.required && <span className="tag">Required</span>}
              <VoteIcon vote={r.vote} />
              {open && pr.canEdit && (
                <Menu
                  title={r.name}
                  className="icon-button small"
                  align="end"
                  items={[
                    {
                      label: r.required ? 'Make optional' : 'Make required',
                      onSelect: () => act('PATCH', `/reviewers/${r.id}`, { required: !r.required }),
                    },
                    { label: 'Remove', danger: true, onSelect: () => act('DELETE', `/reviewers/${r.id}`) },
                  ]}
                >
                  <KebabHorizontalIcon />
                </Menu>
              )}
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Work items" onAdd={pr.canEdit ? () => setAdding('item') : undefined}>
        <ul>
          {pr.workItems.map((w) => (
            <li key={w.id}>
              <TicketLink className="clamp" href={w.url}>
                #{w.id} {w.title}
              </TicketLink>
              {pr.canEdit && (
                <button
                  type="button"
                  className="icon-button small"
                  aria-label={`Unlink ${w.id}`}
                  onClick={() => act('DELETE', `/work-items/${w.id}`)}
                >
                  <XIcon />
                </button>
              )}
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Tags" onAdd={pr.canEdit ? () => setAdding('label') : undefined}>
        <div className="labels">
          {pr.labels.map((l) => (
            <span key={l} className="tag">
              {l}
              {pr.canEdit && (
                <button
                  type="button"
                  aria-label={`Remove ${l}`}
                  onClick={() => act('DELETE', `/labels/${encodeURIComponent(l)}`)}
                >
                  <XIcon size={12} />
                </button>
              )}
            </span>
          ))}
        </div>
      </Section>
      {adding === 'person' && (
        <PeopleSheet
          exclude={[pr.author, ...pr.reviewers]}
          onClose={close}
          onPick={(p) => act('PUT', `/reviewers/${p.id}`, { required: false })}
        />
      )}
      {adding === 'item' && (
        <AskSheet
          title="Link work item"
          label="Number"
          numeric
          onClose={close}
          onSubmit={(v) => act('PUT', `/work-items/${v}`)}
        />
      )}
      {adding === 'label' && (
        <AskSheet
          title="Add tag"
          label="Tag"
          onClose={close}
          onSubmit={(name) => act('POST', '/labels', { name })}
        />
      )}
    </aside>
  );
}

type AskProps = {
  title: string;
  label: string;
  numeric?: boolean;
  onClose: () => void;
  onSubmit: (value: string) => Promise<unknown>;
};

function AskSheet({ title, label, numeric, onClose, onSubmit }: AskProps) {
  const [value, setValue] = useKept(`ask/${title}`, '');
  const [busy, setBusy] = useState(false);
  const clean = numeric ? value.replace(/\D/g, '') : value.trim();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!clean || busy) return;
    setBusy(true);
    const ok = await onSubmit(clean);
    setBusy(false);
    if (ok !== undefined) dismissSheet();
  };
  return (
    <Sheet title={title} size="small" onClose={onClose}>
      <form onSubmit={submit} className="ask">
        <label className="field">
          <span>{label}</span>
          <input
            autoFocus
            data-autofocus
            value={value}
            inputMode={numeric ? 'numeric' : 'text'}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <button type="submit" className="button primary" disabled={!clean || busy}>
          {title}
        </button>
      </form>
    </Sheet>
  );
}

type PeopleProps = { exclude: Person[]; onClose: () => void; onPick: (p: Person) => unknown };

export function PeopleSheet({ exclude, onClose, onPick }: PeopleProps) {
  const [query, setQuery] = useState('');
  const found = usePeople(query.trim());
  const people = (found.data ?? []).filter((p) => !exclude.some((x) => x.id === p.id));
  return (
    <Sheet title="Add reviewer" size="small" onClose={onClose}>
      <label className="field">
        <span>Name</span>
        <input
          autoFocus
          data-autofocus
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div className="menu-rows">
        {people.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => {
              onPick(p);
              dismissSheet();
            }}
          >
            <Avatar person={p} />
            <span>{p.name}</span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}
