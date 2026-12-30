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

type ChecksProps = { pr: PrDetail; onConflicts: () => void };

export function Checks({ pr, onConflicts }: ChecksProps) {
  const act = usePrAction(pr.id);
  const runs = usePrRuns(pr.id).data ?? [];
  const merge = <MergeRow state={pr.mergeState} onConflicts={onConflicts} />;
  return (
    <>
      {pr.status === 'active' && (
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
    </>
  );
}

/** What can be added to a pull request, with the tags before the work items where `tagsFirst`. */
export function Additions({ pr, tagsFirst }: { pr: PrDetail; tagsFirst: boolean }) {
  const act = usePrAction(pr.id);
  const [adding, setAdding] = useKept<Adding>(`adding/${pr.id}`, null);
  const open = pr.status === 'active';
  // A sheet says so only after it faded out, and by then another one can be open.
  const closes = (it: Adding) => () => setAdding((now) => (now === it ? null : now));
  const items = (
    <Section key="items" title="Work items" onAdd={pr.canEdit ? () => setAdding('item') : undefined}>
      <ul className="items">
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
  );
  const tags = (
    <Section key="tags" title="Tags" onAdd={pr.canEdit ? () => setAdding('label') : undefined}>
      <div className="labels">
        {pr.labels.map((l) => (
          <span key={l} className="tag">
            <span className="ellipsis">{l}</span>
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
  );
  return (
    <>
      <Section title="Reviewers" onAdd={open && pr.canEdit ? () => setAdding('person') : undefined}>
        <ul>
          {pr.reviewers.map((r) => (
            <li key={r.id}>
              <Avatar person={r} />
              <span className="reviewer">
                <span className="ellipsis">{r.name}</span>
                {r.required && <span className="tag">Required</span>}
              </span>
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
      {tagsFirst ? [tags, items] : [items, tags]}
      {adding === 'person' && (
        <PeopleSheet
          exclude={[pr.author, ...pr.reviewers]}
          onClose={closes('person')}
          onPick={(p) => act('PUT', `/reviewers/${p.id}`, { required: false })}
        />
      )}
      {adding === 'item' && <WorkItemSheet pr={pr} onClose={closes('item')} />}
      {adding === 'label' && <TagSheet pr={pr} onClose={closes('label')} />}
    </>
  );
}
