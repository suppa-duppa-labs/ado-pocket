import { AlertIcon, ChevronDownIcon, CommentIcon, SyncIcon, XCircleFillIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import { inRepos, numberIn } from '../../shared/search';
import type { Group, ListedPr, Person, PrStatus, PrSummary } from '../../shared/types';
import { useFoundPrs, useListedPrs, usePrs, usePublish } from './api';
import { findIn } from './finding';
import { ago, plural } from './format';
import { ListFrame, ListRow } from './ListFrame';
import { authorsOf, narrowed, reviewersOf, tagsIn, usefulFor, usefulTags } from './narrow';
import { cleared, PrFilterMenu } from './PrFilter';
import { prRowMenu } from './pr/PrMenu';
import { useSpacePrefs } from './prefs';
import { paths } from './router';
import { useSpace } from './space';
import { useActivity, useFocusKept, useInUse } from './steady';
import { useKept } from './turning';
import { Avatar, Bones, Failure, LineCounts, Segmented, VoteIcon } from './ui/bits';
import { useMinuteTick, usePhone, useSettled } from './ui/hooks';
import { PrIcon } from './ui/PrIcon';
import { toast } from './ui/Toast';

const groups: { id: Group; title: string }[] = [
  { id: 'review', title: 'To review' },
  { id: 'mine', title: 'Mine' },
  { id: 'other', title: 'Other' },
];
const statuses: { value: PrStatus; label: string }[] = [
  { value: 'active', label: 'Open' },
  { value: 'completed', label: 'Completed' },
  { value: 'abandoned', label: 'Abandoned' },
];

const TYPING_MS = 150;

export const myVote = (pr: Pick<PrSummary, 'reviewers'>, me: Person) =>
  pr.reviewers.find((r) => r.id === me.id)?.vote ?? 0;

type Props = {
  me: Person;
  hidden: boolean;
  covered: boolean;
  selected: number | null;
  onNew: () => void;
  onSettings: () => void;
};

export function PrList({ me, hidden, covered, selected, onNew, onSettings }: Props) {
  useMinuteTick();
  const [status, setStatus] = useKept<PrStatus>('prs/status', 'active');
  const [text, setText] = useKept('prs/text', '');
  const { prefs } = useSpace();
  const spacePrefs = useSpacePrefs();
  const { repos, collapsed, prOrder, prFilters, prAuthor, prReviewer, prTags } = spacePrefs;
  const { prNotAuthors, prNotReviewers, prNotTags } = spacePrefs;
  const { query, everyone, loadMore } = useListedPrs(status, prAuthor?.id ?? null);
  const [loadingMore, setLoadingMore] = useState(false);

  const typed = text.trim();
  const searching = typed !== '';
  const asked = useSettled(typed, TYPING_MS);
  const found = useFoundPrs(asked, repos, prAuthor?.id ?? null);
  const open = usePrs('active');
  const pages = found.data?.pages;
  const answered = asked === typed && !found.isPlaceholderData && pages !== undefined;
  const finished = answered && pages.every((p) => p.complete);
  const failed = asked === typed && found.isError && !finished;

  const all = useMemo(() => {
    if (!searching) return (query.data?.prs ?? []).filter((pr) => inRepos(repos, pr.repo.id));
    const project = (pages?.[0] ?? query.data)?.project;
    return findIn({
      text: typed,
      repos,
      loaded: [query.data, open.data].flatMap((p) => (p?.project === project ? (p?.prs ?? []) : [])),
      found: pages?.flatMap((p) => p.prs) ?? [],
      answered,
    });
  }, [query.data, open.data, pages, answered, repos, searching, typed]);
  const shown = useMemo(() => {
    const filters = usefulFor(status, prFilters);
    const how = {
      filters,
      author: prAuthor,
      reviewer: prReviewer,
      tags: usefulTags(status, prTags),
      notAuthors: prNotAuthors,
      notReviewers: prNotReviewers,
      notTags: prNotTags,
    };
    return narrowed(all, how, { me, open: selected });
  }, [
    all,
    status,
    prFilters,
    prAuthor,
    prReviewer,
    prTags,
    prNotAuthors,
    prNotReviewers,
    prNotTags,
    me,
    selected,
  ]);
  const isNarrowed =
    prAuthor !== null ||
    prReviewer !== null ||
    usefulTags(status, prTags).length > 0 ||
    prNotAuthors.length + prNotReviewers.length + prNotTags.length > 0 ||
    usefulFor(status, prFilters).length > 0;
  const { authors, reviewers, tags } = useMemo(() => {
    const loaded = [...(open.data?.prs ?? []), ...(everyone.data?.prs ?? []), ...(query.data?.prs ?? [])];
    const known = [...loaded.filter((pr) => inRepos(repos, pr.repo.id)), ...all];
    return {
      authors: authorsOf(known, me, [prAuthor ?? [], prNotAuthors].flat()),
      reviewers: reviewersOf(known, me, [prReviewer ?? [], prNotReviewers].flat()),
      tags: tagsIn(known, [...usefulTags(status, prTags), ...prNotTags]),
    };
  }, [
    open.data,
    everyone.data,
    query.data,
    all,
    repos,
    me,
    status,
    prAuthor,
    prReviewer,
    prTags,
    prNotAuthors,
    prNotReviewers,
    prNotTags,
  ]);

  const byActivity = status === 'active' && prOrder === 'activity';
  const { inUse, leave, handlers } = useInUse(covered || hidden);
  const activity = useActivity(open.data?.prs, inUse);
  const focusKept = useFocusKept();

  const sections = useMemo(
    () =>
      (status === 'active' ? groups : []).map((g) => ({
        ...g,
        prs: shown
          .filter((pr) => pr.status === status && pr.group === g.id)
          .sort((a, b) => {
            if (byActivity) {
              const named = numberIn(typed);
              const at = (pr: ListedPr) => Date.parse(activity.get(pr.id) ?? pr.createdAt);
              return Number(b.id === named) - Number(a.id === named) || at(b) - at(a) || b.id - a.id;
            }
            return g.id === 'review'
              ? Number(myVote(a, me) !== 0) - Number(myVote(b, me) !== 0) || b.id - a.id
              : 0;
          }),
      })),
    [shown, me, status, byActivity, activity, typed],
  );
  const closed = status === 'active' ? [] : shown.filter((pr) => pr.status === status);
  const elsewhere = statuses
    .filter((s) => s.value !== status)
    .map((s) => ({ ...s, prs: shown.filter((pr) => pr.status === s.value) }));

  const toggle = (id: Group) =>
    prefs.set({ collapsed: collapsed.includes(id) ? collapsed.filter((c) => c !== id) : [...collapsed, id] });

  const hasMore = searching ? answered && found.hasNextPage : query.data?.more;
  const more = async () => {
    setLoadingMore(true);
    try {
      await loadMore();
    } catch (e) {
      toast.error((e as Error).message);
    }
    setLoadingMore(false);
  };

  const row = (pr: ListedPr) => (
    <PrRow
      key={pr.id}
      pr={pr}
      at={(byActivity && activity.get(pr.id)) || (pr.closedAt ?? pr.createdAt)}
      me={me}
      selected={pr.id === selected}
    />
  );

  return (
    <ListFrame
      name="Pull requests"
      hidden={hidden}
      views={<Segmented label="Status" value={status} options={statuses} onChange={setStatus} />}
      filter={<PrFilterMenu status={status} authors={authors} reviewers={reviewers} tags={tags} />}
      text={text}
      onText={setText}
      addLabel="New pull request"
      onAdd={onNew}
      onSettings={onSettings}
      onRefreshed={leave}
    >
      {(query.isPending || (query.isPlaceholderData && !searching && shown.length === 0)) && (
        <Bones rows={12} />
      )}
      {query.isError && !query.data && <Failure error={query.error} onRetry={query.refetch} />}
      {shown.length === 0 && !hasMore && (searching ? finished : query.data && !query.isPlaceholderData) && (
        <div className="empty">
          <p>{searching || repos.length > 0 || isNarrowed ? 'No pull requests match' : 'No pull requests'}</p>
          {isNarrowed && (
            <button type="button" className="button" onClick={() => prefs.set(cleared)}>
              Clear filters
            </button>
          )}
        </div>
      )}
      <div
        ref={focusKept.list}
        {...handlers}
        onFocus={(e) => {
          focusKept.onFocus(e);
          handlers.onFocus(e);
        }}
      >
        {sections.map(({ id, title, prs }) => {
          if (prs.length === 0) return null;
          const closed = collapsed.includes(id) && !searching;
          return (
            <section key={id} className="group">
              <h2>
                <button type="button" aria-expanded={!closed} onClick={() => toggle(id)}>
                  <ChevronDownIcon className="twist" />
                  {title}
                  <span className="count">{prs.length}</span>
                </button>
              </h2>
              {!closed && <ul>{prs.map(row)}</ul>}
            </section>
          );
        })}
        {closed.length > 0 && <ul>{closed.map(row)}</ul>}
        {elsewhere.map(
          ({ value, label, prs }) =>
            prs.length > 0 && (
              <section key={value} className="group">
                <h2>
                  <span>
                    {label}
                    <span className="count">{prs.length}</span>
                  </span>
                </h2>
                <ul>{prs.map(row)}</ul>
              </section>
            ),
        )}
      </div>
      {searching && failed && <Failure error={found.error as Error} onRetry={found.refetch} />}
      {searching && !failed && !finished && (
        <p className="searching">
          <SyncIcon className="spin" /> Searching
        </p>
      )}
      {hasMore && (
        <button
          type="button"
          className="button wide"
          disabled={loadingMore || found.isFetchingNextPage}
          onClick={() => (searching ? found.fetchNextPage() : more())}
        >
          {loadingMore || found.isFetchingNextPage ? <SyncIcon className="spin" /> : 'Load more'}
        </button>
      )}
    </ListFrame>
  );
}

type RowProps = { pr: ListedPr; at: string; me: Person; selected: boolean };

function PrRow({ pr, at, me, selected }: RowProps) {
  const phone = usePhone();
  const publish = usePublish();
  const vote = myVote(pr, me);
  const isMineOpen = pr.group === 'mine' && pr.status === 'active';
  const votes = isMineOpen ? pr.reviewers.filter((r) => r.vote !== 0) : [];
  return (
    <ListRow
      to={paths.pr(pr.id)}
      selected={selected}
      unread={pr.unread}
      menu={prRowMenu(pr.title, pr.url, pr.canPublish ? () => publish(pr.id) : undefined)}
    >
      <span className="pr-lead">
        {isMineOpen ? (
          <PrIcon pr={pr} size={phone ? 20 : 16} />
        ) : (
          <Avatar person={pr.author} size={phone ? 32 : 24} />
        )}
      </span>
      <span className="pr-main">
        <span className="pr-title">{pr.title}</span>
        <span className="pr-meta">
          <span>#{pr.id}</span>
          <span className="ellipsis">{pr.repo.short}</span>
          <span>{ago(at)}</span>
          {pr.isDraft && <span className="tag">Draft</span>}
          <span className="pr-signals">
            {pr.lines && <LineCounts {...pr.lines} />}
            {pr.autoComplete && <span className="tag">Auto</span>}
            {pr.conflicts && <AlertIcon className="tone-warn" aria-label="Conflicts" />}
            {pr.failedChecks > 0 && (
              <XCircleFillIcon className="tone-bad" aria-label={plural(pr.failedChecks, 'failed check')} />
            )}
            {pr.activeThreads > 0 && (
              <span className="pr-comments" title={plural(pr.activeThreads, 'open comment')}>
                <CommentIcon /> {pr.activeThreads}
              </span>
            )}
            {!isMineOpen && vote !== 0 && <VoteIcon vote={vote} />}
            {votes.map((r) => (
              <VoteIcon key={r.id} vote={r.vote} />
            ))}
          </span>
        </span>
      </span>
    </ListRow>
  );
}
