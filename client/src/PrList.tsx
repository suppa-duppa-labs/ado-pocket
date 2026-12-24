import { AlertIcon, ChevronDownIcon, CommentIcon, SyncIcon, XCircleFillIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import type { Group, Person, PrStatus, PrSummary } from '../../shared/types';
import { call, type PrPage, queryClient, usePrs } from './api';
import { ago, plural } from './format';
import { inRepos, ListFrame, ListRow, matches } from './ListFrame';
import { setPrefs, usePrefs } from './prefs';
import { paths } from './router';
import { Avatar, Bones, Failure, PrIcon, Segmented, VoteIcon } from './ui/bits';
import { useMinuteTick, usePhone } from './ui/hooks';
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

export const myVote = (pr: Pick<PrSummary, 'reviewers'>, me: Person) =>
  pr.reviewers.find((r) => r.id === me.id)?.vote ?? 0;

type Props = {
  me: Person;
  hidden: boolean;
  selected: number | null;
  onNew: () => void;
  onSettings: () => void;
};

export function PrList({ me, hidden, selected, onNew, onSettings }: Props) {
  useMinuteTick();
  const [status, setStatus] = useState<PrStatus>('active');
  const [text, setText] = useState('');
  const { repos, collapsed } = usePrefs();
  const query = usePrs(status);
  const [loadingMore, setLoadingMore] = useState(false);

  const sections = useMemo(() => {
    const shown = (query.data?.prs ?? []).filter(
      (pr) =>
        inRepos(repos, pr.repo.id) &&
        matches(text, pr.id, pr.title, pr.author.name, pr.source, pr.repo.short),
    );
    return groups.map((g) => ({
      ...g,
      prs: shown
        .filter((pr) => pr.group === g.id)
        .sort((a, b) =>
          g.id === 'review' && status === 'active'
            ? Number(myVote(a, me) !== 0) - Number(myVote(b, me) !== 0) || b.id - a.id
            : 0,
        ),
    }));
  }, [query.data, repos, text, me, status]);

  const toggle = (id: Group) =>
    setPrefs({ collapsed: collapsed.includes(id) ? collapsed.filter((c) => c !== id) : [...collapsed, id] });

  const more = async () => {
    setLoadingMore(true);
    try {
      const page = await call<PrPage>('GET', `/prs?status=${status}&skip=${query.data?.prs.length ?? 0}`);
      queryClient.setQueryData<PrPage>(
        ['prs', status],
        (now) => now && { ...page, prs: [...now.prs, ...page.prs] },
      );
    } catch (e) {
      toast.error((e as Error).message);
    }
    setLoadingMore(false);
  };

  const total = sections.reduce((n, s) => n + s.prs.length, 0);

  return (
    <ListFrame
      name="Pull requests"
      hidden={hidden}
      views={<Segmented label="Status" value={status} options={statuses} onChange={setStatus} />}
      text={text}
      onText={setText}
      addLabel="New pull request"
      onAdd={onNew}
      onSettings={onSettings}
    >
      {query.isPending && <Bones rows={12} />}
      {query.isError && !query.data && <Failure error={query.error} onRetry={query.refetch} />}
      {query.data && total === 0 && (
        <p className="empty">{text || repos.length > 0 ? 'No pull requests match' : 'No pull requests'}</p>
      )}
      {sections.map(({ id, title, prs }) => {
        if (prs.length === 0) return null;
        const closed = collapsed.includes(id) && !text;
        return (
          <section key={id} className="group">
            <h2>
              <button type="button" aria-expanded={!closed} onClick={() => toggle(id)}>
                <ChevronDownIcon className="twist" />
                {title}
                <span className="count">{prs.length}</span>
              </button>
            </h2>
            {!closed && (
              <ul>
                {prs.map((pr) => (
                  <PrRow key={pr.id} pr={pr} me={me} selected={pr.id === selected} />
                ))}
              </ul>
            )}
          </section>
        );
      })}
      {query.data?.more && (
        <button type="button" className="button wide" disabled={loadingMore} onClick={more}>
          {loadingMore ? <SyncIcon className="spin" /> : 'Load more'}
        </button>
      )}
    </ListFrame>
  );
}

function PrRow({ pr, me, selected }: { pr: PrSummary; me: Person; selected: boolean }) {
  const phone = usePhone();
  const vote = myVote(pr, me);
  const votes = pr.group === 'mine' ? pr.reviewers.filter((r) => r.vote !== 0) : [];
  return (
    <ListRow to={paths.pr(pr.id)} selected={selected} unread={pr.unread}>
      <span className="pr-lead">
        {pr.group === 'mine' ? (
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
          <span>{ago(pr.closedAt ?? pr.createdAt)}</span>
          {pr.isDraft && <span className="tag">Draft</span>}
          <span className="pr-signals">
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
            {pr.group === 'review' && vote !== 0 && <VoteIcon vote={vote} />}
            {votes.map((r) => (
              <VoteIcon key={r.id} vote={r.vote} />
            ))}
          </span>
        </span>
      </span>
    </ListRow>
  );
}
