import { SyncIcon, TagIcon } from '@primer/octicons-react';
import { useState } from 'react';
import type { Deployment, GitRef, RunKind, RunSummary, StageSummary } from '../../../shared/types';
import { fetchRuns, isActive, useEnvironments, usePipelines, useRuns } from '../api';
import { ago, dayLabel, runLabel } from '../format';
import { inRepos, ListFrame, ListRow, matches } from '../ListFrame';
import { type Prefs, setPrefs, usePrefs } from '../prefs';
import { paths } from '../router';
import { Avatar, Bones, Failure, RunIcon, Segmented } from '../ui/bits';
import { useMinuteTick, usePhone } from '../ui/hooks';
import { toast } from '../ui/Toast';

const views: { value: Prefs['runsView']; label: string }[] = [
  { value: 'deployments', label: 'Deployments' },
  { value: 'all', label: 'All' },
  { value: 'environments', label: 'Environments' },
];

type Props = { hidden: boolean; selected: number | null; onRun: () => void; onSettings: () => void };

export function RunList({ hidden, selected, onRun, onSettings }: Props) {
  useMinuteTick();
  const { runsView, repos } = usePrefs();
  const [text, setText] = useState('');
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
          onChange={(view) => setPrefs({ runsView: view })}
        />
      }
      text={text}
      onText={setText}
      addLabel="Run pipeline"
      onAdd={canRun ? onRun : null}
      onSettings={onSettings}
    >
      {runsView === 'environments' ? (
        <Environments repos={repos} text={text} selected={selected} />
      ) : (
        <Runs
          key={`${runsView} ${repos.join()}`}
          kind={runsView}
          repos={repos}
          text={text}
          selected={selected}
        />
      )}
    </ListFrame>
  );
}

const groupOf = (run: RunSummary) => {
  if (run.needsMe) return 'Needs your approval';
  return isActive(run.state) ? 'In progress' : dayLabel(run.queuedAt);
};
const urgency = (run: RunSummary) => (run.needsMe ? 0 : isActive(run.state) ? 1 : 2);

type ListProps = { repos: string[]; text: string; selected: number | null };

function Runs({ kind, repos, text, selected }: ListProps & { kind: RunKind }) {
  const query = useRuns(kind, repos);
  const [older, setOlder] = useState<{ runs: RunSummary[]; more: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  if (query.isError && !query.data) return <Failure error={query.error} onRetry={query.refetch} />;
  if (!query.data) return <Bones rows={12} />;

  const known = new Map([...(older?.runs ?? []), ...query.data.runs].map((r) => [r.id, r]));
  const loaded = [...known.values()].sort((a, b) => urgency(a) - urgency(b) || b.id - a.id);
  const more = async () => {
    const oldest = loaded.map((r) => r.queuedAt).sort()[0];
    setLoading(true);
    try {
      const page = await fetchRuns(kind, repos, oldest);
      setOlder({ runs: [...loaded, ...page.runs], more: page.more });
    } catch (e) {
      toast.error((e as Error).message);
    }
    setLoading(false);
  };
  const shown = loaded.filter((r) =>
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
              {urgency(runs[0] as RunSummary) < 2 && <span className="count">{runs.length}</span>}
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

function Environments({ repos, text, selected }: ListProps) {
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
  return (
    <>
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
  deployment: { pipeline, live, liveAt, latest },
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
    </>
  );
}
