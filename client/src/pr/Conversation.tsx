import {
  AlertIcon,
  ArrowRightIcon,
  EyeIcon,
  GitMergeIcon,
  PeopleIcon,
  RepoPushIcon,
} from '@primer/octicons-react';
import { useEffect, useMemo, useRef } from 'react';
import type { PrDetail, Thread, TimelineEvent } from '../../../shared/types';
import { useDrafts } from '../api';
import { ago, fullDate, plural } from '../format';
import { Markdown } from '../Markdown';
import { DraftCard, NewCommentBox, ThreadCard } from '../Threads';
import { Avatar, PrIcon } from '../ui/bits';
import { Details } from './Details';

const eventIcons = {
  vote: EyeIcon,
  push: RepoPushIcon,
  reviewers: PeopleIcon,
  status: GitMergeIcon,
  other: EyeIcon,
};

type Entry = { at: string; thread: Thread } | { at: string; event: TimelineEvent };

const stateLabel = (pr: PrDetail) =>
  pr.status === 'active'
    ? pr.isDraft
      ? 'Draft'
      : 'Open'
    : pr.status === 'completed'
      ? 'Completed'
      : 'Abandoned';

export function Conversation({ pr, focus }: { pr: PrDetail; focus: number | null }) {
  const root = useRef<HTMLDivElement>(null);
  const drafts = useDrafts(pr.id).data ?? [];
  const entries = useMemo(() => {
    const all: Entry[] = [
      ...pr.threads.map((thread) => ({ at: thread.comments[0]?.createdAt ?? '', thread })),
      ...pr.timeline.map((event) => ({ at: event.at, event })),
    ];
    return all.sort((a, b) => a.at.localeCompare(b.at));
  }, [pr.threads, pr.timeline]);

  useEffect(() => {
    if (focus === null) return;
    const target = root.current?.querySelector(`[data-thread="${focus}"]`);
    if (!target) return;
    target.scrollIntoView({ block: 'center' });
    target.classList.add('flash');
  }, [focus]);

  return (
    <div className="conversation" ref={root}>
      <div className="conversation-main">
        <h1>{pr.title}</h1>
        <div className="byline">
          <span className="state">
            <PrIcon pr={pr} /> {stateLabel(pr)}
          </span>
          <Avatar person={pr.author} />
          <span>{pr.author.name}</span>
          <time dateTime={pr.createdAt} title={fullDate(pr.createdAt)}>
            {ago(pr.createdAt)}
          </time>
          <span className="branches">
            <code>{pr.source}</code>
            <ArrowRightIcon aria-label="into" />
            <code>{pr.target}</code>
          </span>
        </div>
        {pr.conflicts && (
          <div className="notice">
            <AlertIcon className="tone-warn" />
            <div>
              <strong>Conflicts in {plural(pr.conflictFiles.length, 'file')}</strong>
              <ul>
                {pr.conflictFiles.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </div>
          </div>
        )}
        {pr.mergeError && !pr.conflicts && (
          <div className="notice">
            <AlertIcon className="tone-warn" />
            <div>{pr.mergeError}</div>
          </div>
        )}
        {pr.description && <Markdown text={pr.description} mentions={pr.mentions} />}
      </div>
      <Details pr={pr} />
      <div className="timeline">
        {entries.map((e) =>
          'thread' in e ? (
            <ThreadCard key={e.thread.id} pr={pr} thread={e.thread} showPlace />
          ) : (
            <EventLine key={e.event.id} event={e.event} />
          ),
        )}
        {drafts
          .filter((d) => d.anchor === null)
          .map((d) => (
            <DraftCard key={d.id} pr={pr} draft={d} />
          ))}
        {pr.canEdit && <NewCommentBox pr={pr} draft={{ anchor: null }} storageKey={`general:${pr.id}`} />}
      </div>
    </div>
  );
}

function EventLine({ event }: { event: TimelineEvent }) {
  const Icon = eventIcons[event.kind];
  return (
    <div className="event">
      <Icon />
      <span>
        {event.actor && <strong>{event.actor.name} </strong>}
        {event.text}
      </span>
      <time dateTime={event.at} title={fullDate(event.at)}>
        {ago(event.at)}
      </time>
    </div>
  );
}
