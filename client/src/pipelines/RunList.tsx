import { ChevronDownIcon, GitCommitIcon, GitMergeIcon, SyncIcon, TagIcon } from '@primer/octicons-react';
import { useState } from 'react';
import { inRepos, matches } from '../../../shared/search';
import type {
  Deployment,
  GitRef,
  RunChange,
  RunDetail,
  RunKind,
  RunSummary,
  StageSummary,
} from '../../../shared/types';
import { fetchRuns, isActive, useEnvironments, usePipelines, useRun, useRuns } from '../api';
import { ago, dayLabel, runLabel, waitingLabel } from '../format';
import { ListFrame, ListRow } from '../ListFrame';
import { prRowMenu } from '../pr/PrMenu';
import { type SpacePrefs, useSpacePrefs } from '../prefs';
import { paths } from '../router';
import { useSpace } from '../space';
import { useKept } from '../turning';
import { Avatar, Bones, Failure, RunIcon, Segmented } from '../ui/bits';
import { useMinuteTick, usePhone } from '../ui/hooks';
import { toast } from '../ui/Toast';

const views: { value: SpacePrefs['runsView']; label: string }[] = [
  { value: 'deployments', label: 'Deployments' },
  { value: 'all', label: 'All' },
  { value: 'environments', label: 'Environments' },
];

type Props = { hidden: boolean; selected: number | null; onRun: () => void; onSettings: () => void };

export function RunList({ hidden, selected, onRun, onSettings }: Props) {
  useMinuteTick();
  const { prefs } = useSpace();
  const { runsView, repos } = useSpacePrefs();
  const [text, setText] = useKept('runs/text', '');
  const open = useRun(selected, false).data;
  const canRun = usePipelines().data?.some((p) => p.canRun) ?? true;
  return (
    <ListFrame
      name="Pipelines"
      hidden={hidden}
      views={
        <Segmented
          label="View"
          value={runsView}
          options={views}
          onChange={(view) => prefs.set({ runsView: view })}
        />
      }
      text={text}
      onText={setText}
      addLabel="Run pipeline"
      onAdd={canRun ? onRun : null}
      onSettings={onSettings}
    >
      {runsView === 'environments' ? (
        <Environments repos={repos} text={text} open={open} selected={selected} />
      ) : (
        <Runs
          key={`${runsView} ${repos.join()}`}
          kind={runsView}
          repos={repos}
          text={text}
          open={open}
          selected={selected}
        />
      )}
    </ListFrame>
  );
}

const urgency = ({ needsMe, state }: RunSummary) =>
  needsMe ? 0 : state === 'running' || state === 'queued' ? 1 : 2;
const byUrgency = (a: RunSummary, b: RunSummary) => urgency(a) - urgency(b) || b.id - a.id;
const groupOf = (run: RunSummary) => {
  if (run.needsMe) return 'Needs your approval';
  return urgency(run) === 1 ? 'Today' : dayLabel(run.queuedAt);
};

/** The run that is open is in the list also when the view has no place for it. */
type ListProps = { repos: string[]; text: string; open: RunDetail | undefined; selected: number | null };

function Runs({ kind, repos, text, open, selected }: ListProps & { kind: RunKind }) {
  const { call } = useSpace();
  const query = useRuns(kind, repos);
  const [older, setOlder] = useKept<{ runs: RunSummary[]; more: boolean } | null>(
    `runs/${kind}/${repos.join()}`,
    null,
  );
  const [loading, setLoading] = useState(false);
  if (query.isError && !query.data) return <Failure error={query.error} onRetry={query.refetch} />;
  if (!query.data) return <Bones rows={12} />;

  const known = new Map([...(older?.runs ?? []), ...query.data.runs].map((r) => [r.id, r]));
  const loaded = [...known.values()].sort(byUrgency);
  const more = async () => {
    const finished = loaded.filter((r) => !isActive(r.state));
    const oldest = finished.map((r) => r.queuedAt).sort()[0];
    setLoading(true);
    try {
      const page = await fetchRuns(call, kind, repos, oldest);
      setOlder({ runs: [...finished, ...page.runs], more: page.more });
    } catch (e) {
      toast.error((e as Error).message);
    }
    setLoading(false);
  };
  const all = open && !known.has(open.id) ? [...loaded, open].sort(byUrgency) : loaded;
  const shown = all.filter((r) =>
    matches(text, r.id, r.number, r.title, r.pipeline.name, r.ref?.name, r.by?.name),
  );
  return (
    <>
      {shown.length === 0 && <p className="empty">{text ? 'No runs match' : 'No runs'}</p>}
      {[...Map.groupBy(shown, groupOf)].map(([title, runs]) => (
        <section key={title} className="group">
          <h2>
            <span>
              {title}
              {runs[0]?.needsMe && <span className="count">{runs.length}</span>}
            </span>
          </h2>
          <ul>
            {runs.map((run) => (
              <RunRow key={run.id} run={run} selected={run.id === selected} />
            ))}
          </ul>
        </section>
      ))}
      {(older ?? query.data).more && (
        <button type="button" className="button wide" disabled={loading} onClick={more}>
          {loading ? <SyncIcon className="spin" /> : 'Load more'}
        </button>
      )}
    </>
  );
}

export function RefName({ value }: { value: GitRef }) {
  return (
    <span className="ellipsis" title={value.name}>
      {value.tag && <TagIcon size={12} aria-label="Tag" />} {value.name}
    </span>
  );
}

export function StageIcons({ stages }: { stages: StageSummary[] }) {
  if (stages.length < 2) return null;
  return (
    <span className="pr-signals stage-icons">
      {stages.map((s) => (
        <span key={s.ref} title={`${s.name}: ${runLabel[s.state]}`}>
          <RunIcon state={s.state} size={12} label={`${s.name}: ${runLabel[s.state]}`} />
        </span>
      ))}
    </span>
  );
}

function RunRow({ run, selected }: { run: RunSummary; selected: boolean }) {
  const phone = usePhone();
  return (
    <ListRow to={paths.run(run.id)} selected={selected}>
      <span className="pr-lead">
        <RunIcon state={run.state} size={phone ? 20 : 16} />
      </span>
      <span className="pr-main">
        <span className="pr-title">{run.title}</span>
        <span className="pr-meta">
          {run.by && <Avatar person={run.by} size={16} />}
          <span>{run.pipeline.name}</span>
          {run.ref && <RefName value={run.ref} />}
          <span>{ago(run.queuedAt)}</span>
          <StageIcons stages={run.stages} />
        </span>
      </span>
    </ListRow>
  );
}

function Environments({ repos, text, open, selected }: ListProps) {
  const query = useEnvironments(true);
  if (query.isError && !query.data) return <Failure error={query.error} onRetry={query.refetch} />;
  if (!query.data) return <Bones rows={12} />;
  const shown = query.data
    .map((e) => ({
      ...e,
      deployments: e.deployments.filter(
        (d) =>
          inRepos(repos, d.pipeline.repoId) &&
          matches(text, e.name, d.pipeline.name, d.live?.title, d.live?.ref?.name),
      ),
    }))
    .filter((e) => e.deployments.length > 0);
  const isListed = shown.some((e) =>
    e.deployments.some((d) => d.live?.id === open?.id || d.latest?.run === open?.id),
  );
  return (
    <>
      {open && !isListed && !text && (
        <ul>
          <RunRow run={open} selected />
        </ul>
      )}
      {shown.length === 0 && <p className="empty">{text ? 'No deployments match' : 'No deployments'}</p>}
      {shown.map((e) => (
        <section key={e.id} className="group">
          <h2>
            <span>{e.name}</span>
          </h2>
          <ul>
            {e.deployments.map((d) => (
              <DeploymentRows key={d.pipeline.id} deployment={d} selected={selected} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function DeploymentRows({
  deployment: { pipeline, live, liveAt, latest, waiting },
  selected,
}: {
  deployment: Deployment;
  selected: number | null;
}) {
  const phone = usePhone();
  const size = phone ? 20 : 16;
  return (
    <>
      {latest && (
        <ListRow to={paths.run(latest.run)} selected={latest.run === selected}>
          <span className="pr-lead">
            <RunIcon state={latest.state} size={size} />
          </span>
          <span className="pr-main">
            <span className="pr-title">{pipeline.name}</span>
            <span className="pr-meta">
              <span>{runLabel[latest.state]}</span>
              <span className="ellipsis">{latest.number}</span>
            </span>
          </span>
        </ListRow>
      )}
      {live && (
        <ListRow to={paths.run(live.id)} selected={live.id === selected}>
          <span className="pr-lead">
            <RunIcon state="passed" size={size} label="Live" />
          </span>
          <span className="pr-main">
            <span className="pr-title">
              {pipeline.name}
              {live.ref?.tag && <strong> {live.ref.name}</strong>}
            </span>
            <span className="clamp">{live.title}</span>
            <span className="pr-meta">
              {live.by && <Avatar person={live.by} size={16} />}
              {live.ref && !live.ref.tag && <RefName value={live.ref} />}
              {liveAt && <span>{ago(liveAt)}</span>}
            </span>
          </span>
        </ListRow>
      )}
      {waiting.length > 0 && <Waiting id={`${pipeline.id}/${waiting[0]?.sha}`} changes={waiting} />}
    </>
  );
}

function Waiting({ id, changes }: { id: string; changes: RunChange[] }) {
  const [open, setOpen] = useKept(`waiting/${id}`, false);
  return (
    <li className="waiting">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronDownIcon className="twist" />
        <span className="ellipsis">{waitingLabel(changes)}</span>
      </button>
      {open && (
        <ul>
          {changes.map((c) =>
            c.pr ? (
              <ListRow
                key={c.sha}
                to={paths.pr(c.pr)}
                over
                selected={false}
                menu={c.link ? prRowMenu(c.subject, c.link) : undefined}
              >
                <WaitingChange change={c} />
              </ListRow>
            ) : (
              <li key={c.sha} className="pr-row">
                <WaitingChange change={c} />
              </li>
            ),
          )}
        </ul>
      )}
    </li>
  );
}

function WaitingChange({ change: { sha, subject, author, pr } }: { change: RunChange }) {
  const size = usePhone() ? 20 : 16;
  return (
    <>
      <span className="pr-lead">
        {pr ? (
          <GitMergeIcon size={size} className="tone-merged" aria-label="Pull request" />
        ) : (
          <GitCommitIcon size={size} className="tone-muted" aria-label="Commit" />
        )}
      </span>
      <span className="pr-main">
        <span className="pr-title">{subject}</span>
        <span className="pr-meta">
          <span>{pr ? `#${pr}` : sha.slice(0, 8)}</span>
          <span className="ellipsis">{author}</span>
        </span>
      </span>
    </>
  );
}
