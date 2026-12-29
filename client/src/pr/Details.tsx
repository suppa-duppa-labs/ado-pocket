import { AlertIcon, KebabHorizontalIcon, PlusIcon, SyncIcon, XIcon } from '@primer/octicons-react';
import type { ReactNode } from 'react';
import type { MergeState, PrDetail } from '../../../shared/types';
import { usePrAction, usePrRuns } from '../api';
import { StageIcons } from '../pipelines/RunList';
import { paths } from '../router';
import { TextLink } from '../TextLink';
import { useKept } from '../turning';
import { Avatar, CheckIconFor, RunIcon, VoteIcon } from '../ui/bits';
import { Link } from '../ui/Link';
import { Menu } from '../ui/Menu';
import { PeopleSheet, TagSheet, WorkItemSheet } from './Pickers';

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
                  <Link className="ellipsis" to={paths.run(c.run, pr.id)}>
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
                <Link className="ellipsis" to={paths.run(r.id, pr.id)}>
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
              <TextLink className="clamp" href={w.url}>
                #{w.id} {w.title}
              </TextLink>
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
      {adding === 'item' && <WorkItemSheet pr={pr} onClose={close} />}
      {adding === 'label' && <TagSheet pr={pr} onClose={close} />}
    </aside>
  );
}
