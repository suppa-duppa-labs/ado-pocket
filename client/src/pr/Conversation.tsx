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
import { useFold } from '../folds';
import { ago, fullDate, plural } from '../format';
import { Markdown } from '../Markdown';
import { usePrefs } from '../prefs';
import { DraftCard, NewCommentBox, ThreadCard } from '../Threads';
import { useKeptPlace, useKeptRef } from '../turning';
import { Avatar } from '../ui/bits';
import { KeepShown } from '../ui/KeepShown';
import { PrIcon } from '../ui/PrIcon';
import { Additions, Checks } from './Details';
import { useStill } from './still';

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

type Props = {
  pr: PrDetail;
  focus: number | null;
  /** Whether it is in the layout with the changes next to it, where the description does not come first. */
  isWide?: boolean;
};

export function Conversation({ pr, focus, isWide = false }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const conflicts = useRef<HTMLDivElement>(null);
  const drafts = useDrafts(pr.id).data ?? [];
  const { newestFirst, size } = usePrefs();
  const reading = useStill(root, newestFirst, `${size} ${isWide}`);
  const places = useKeptRef(`pr/${pr.id}/places`, new Map<number, string>());
  const entries = useMemo(() => {
    // A thread moves up for a reply only while nobody reads, or it would leave from under their eyes.
    if (root.current && !reading.current()) places.current.clear();
    const placeOf = ({ id, comments }: Thread) => {
      if (!newestFirst) return comments[0]?.createdAt ?? '';
      const at = places.current.get(id) ?? comments.at(-1)?.createdAt ?? '';
      places.current.set(id, at);
      return at;
    };
    const all: Entry[] = [
      ...pr.threads.map((thread) => ({ at: placeOf(thread), thread })),
      ...pr.timeline.map((event) => ({ at: event.at, event })),
    ];
    all.sort((a, b) => a.at.localeCompare(b.at));
    return newestFirst ? all.reverse() : all;
  }, [pr.threads, pr.timeline, newestFirst, reading, places]);

  const mover = useKeptPlace(`pr/${pr.id}`, root, true, true);
  const reached = useKeptRef<number | null>(`pr/${pr.id}/reached`, null);

  const loaded = pr.threads.some((t) => t.id === focus);
  const [opened, setOpened] = useFold(pr, focus);
  useEffect(() => {
    if (focus === null) reached.current = null;
    if (focus === null || !loaded || reached.current === focus) return;
    const target = root.current?.querySelector(`[data-thread="${focus}"]`);
    if (!target) return;
    if (!opened) {
      setOpened(true);
      return;
    }
    reached.current = focus;
    const fits = target.clientHeight < (target.closest('.scroll')?.clientHeight ?? 0);
    mover.current(() => target.scrollIntoView({ block: fits ? 'center' : 'start' }));
    target.classList.add('flash');
  }, [focus, loaded, opened, mover, reached]);

  const sent = useRef<number | null>(null);
  useEffect(() => {
    if (!newestFirst || sent.current === null) return;
    const target = root.current?.querySelector(`[data-thread="${sent.current}"]`);
    if (!target) return;
    sent.current = null;
    mover.current(() => target.scrollIntoView({ block: 'nearest' }));
  }, [entries]);

  const unposted = drafts
    .filter((d) => d.anchor === null)
    .map((d) => <DraftCard key={d.id} pr={pr} draft={d} />);
  const posted = entries.map((e) =>
    'thread' in e ? (
      <ThreadCard key={e.thread.id} pr={pr} thread={e.thread} showPlace />
    ) : (
      <EventLine key={e.event.id} event={e.event} />
    ),
  );
  const box = pr.canEdit && (
    <NewCommentBox
      key="new"
      pr={pr}
      draft={{ anchor: null }}
      storageKey={`general:${pr.id}`}
      onSent={(thread) => {
        sent.current = thread;
      }}
    />
  );

  const head = (
    <div key="head" className="conversation-main">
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
        <div className="notice" ref={conflicts}>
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
    </div>
  );
  const description = (
    <div key="description" className="description" data-part="description">
      {pr.description && <Markdown text={pr.description} mentions={pr.mentions} pr={pr} />}
    </div>
  );
  const checks = (
    <Checks
      pr={pr}
      onConflicts={() => mover.current(() => conflicts.current?.scrollIntoView({ block: 'nearest' }))}
    />
  );
  const timeline = (
    <div key="timeline" className="timeline" data-newest={newestFirst || undefined}>
      {newestFirst ? [box, ...unposted.reverse(), ...posted] : [...posted, ...unposted, box]}
    </div>
  );

  return (
    <div className="conversation" data-wide={isWide || undefined} ref={root}>
      <KeepShown root={root.current} order={isWide ? 'details' : 'description'}>
        {isWide
          ? [
              head,
              <div key="checks" className="checks">
                {checks}
              </div>,
              <aside key="additions" className="details" data-aside>
                <Additions pr={pr} tagsFirst />
              </aside>,
              description,
              timeline,
            ]
          : [
              head,
              description,
              <aside key="details" className="details">
                {checks}
                <Additions pr={pr} tagsFirst={false} />
              </aside>,
              timeline,
            ]}
      </KeepShown>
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
