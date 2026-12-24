import type {
  Environment,
  GitRef,
  Parameter,
  Pipeline,
  RunDetail,
  RunKind,
  RunState,
  RunSummary,
  StageSummary,
  StepLog,
} from '../../shared/types';
import { projectId, whoAmI } from '../ado/api';
import { shortName } from '../ado/map';
import { allowed, pipelineToken } from '../ado/permissions';
import type { RawPr } from '../ado/raw';
import type { Alert } from '../alerts';
import { cached } from '../cached';
import { config } from '../config';
import type { Events } from '../events';
import { mapLimited } from '../limited';
import type { Store } from '../store';
import * as ado from './ado';
import {
  canAnswer,
  deploymentRuns,
  outline,
  parseLog,
  parseParameters,
  runChanges,
  runSummary,
  stagesOf,
} from './map';

const PAGE = 40;
const RECENT = 50;
const CONCURRENCY = 8;
const REMEMBERED_RUNS = 1000;
const MERGE_LEEWAY_MS = 30_000;

type Known = { newest: number; states: Record<number, RunState>; asked: string[] };

const ENVIRONMENT_ORDER = ['dev', 'test', 'prod'];
const environmentRank = (name: string) =>
  (name.includes('-') ? 10 : 0) + ENVIRONMENT_ORDER.findIndex((e) => name.endsWith(e));

export type Runs = ReturnType<typeof createRuns>;

export function createRuns(store: Store, notify: (alerts: Alert[]) => Promise<void>, events: Events) {
  const outlines = new Map<number, { changed: string; stages: StageSummary[] }>();
  const shown = new Map<number, string>();
  const records = cached(60_000, async () => {
    const list = await ado.environments();
    return mapLimited(list, CONCURRENCY, async (e) => ({
      ...e,
      pipelines: deploymentRuns(await ado.deployments(e.id)),
    }));
  });
  let running: Promise<void> | null = null;

  async function outlineOf(b: ado.RawBuild, approvals: ado.RawApproval[]): Promise<StageSummary[]> {
    const known = outlines.get(b.id);
    if (known?.changed === b.lastChangedDate) return known.stages;
    if (b.status === 'notStarted') return [];
    const stages = outline(stagesOf(await ado.timeline(b.id), approvals));
    if (b.status === 'completed') {
      outlines.set(b.id, { changed: b.lastChangedDate, stages });
      const oldest = outlines.keys().next().value;
      if (outlines.size > REMEMBERED_RUNS && oldest !== undefined) outlines.delete(oldest);
    }
    return stages;
  }

  async function summaries(builds: ado.RawBuild[], pending?: ado.RawApproval[]): Promise<RunSummary[]> {
    const [subjects, approvals] = await Promise.all([
      ado.commitSubjects(builds.map((b) => ({ repoId: b.repository.id, sha: b.sourceVersion }))),
      pending ?? (builds.some((b) => b.status !== 'completed') ? ado.pendingApprovals() : []),
    ]);
    const mine = new Set(approvals.filter(canAnswer).map((a) => a.pipeline.owner.id));
    return mapLimited(builds, CONCURRENCY, async (b) =>
      runSummary(b, subjects.get(b.sourceVersion) ?? '', await outlineOf(b, approvals), mine.has(b.id)),
    );
  }

  const unique = (builds: ado.RawBuild[]) => [...new Map(builds.map((b) => [b.id, b])).values()];

  async function pipelines(): Promise<Pipeline[]> {
    const [definitions, environments] = await Promise.all([ado.definitions(), records()]);
    const deploying = new Set(environments.flatMap((e) => [...e.pipelines.keys()]));
    const hosted = [...definitions.values()].filter((d) => d.repository.type === 'TfsGit');
    const project = await projectId();
    const canRun = await allowed(
      hosted.map((d) => ({ permission: 'queueRuns', token: pipelineToken(project, d) })),
    );
    return hosted
      .map((d, i) => ({
        id: d.id,
        name: shortName(d.name),
        repoId: d.repository.id,
        repo: shortName(d.repository.name),
        deploys: deploying.has(d.id),
        canRun: canRun[i] === true,
      }))
      .sort((a, b) => Number(b.deploys) - Number(a.deploys) || a.name.localeCompare(b.name));
  }

  async function list({ kind, repos, before }: { kind: RunKind; repos: string[]; before?: string }) {
    const definitions = (await pipelines())
      .filter((p) => (kind === 'all' || p.deploys) && (repos.length === 0 || repos.includes(p.repoId)))
      .map((p) => p.id);
    if (definitions.length === 0) return { runs: [], more: false };
    const [active, recent] = await Promise.all([
      before ? [] : ado.listBuilds({ definitions, active: true }),
      ado.listBuilds({ definitions, before, top: PAGE }),
    ]);
    const builds = unique([...active, ...recent]).filter((b) => b.queueTime !== before);
    const runs = await summaries(builds.sort((a, b) => b.id - a.id));
    return { runs, more: recent.length === PAGE };
  }

  async function detail(id: number): Promise<RunDetail> {
    const [build, timeline, changes] = await Promise.all([
      ado.build(id),
      ado.timeline(id),
      ado.changes(id).catch(() => []),
    ]);
    const [subjects, approvals] = await Promise.all([
      ado.commitSubjects([{ repoId: build.repository.id, sha: build.sourceVersion }]),
      build.status === 'completed' ? [] : ado.pendingApprovals(),
    ]);
    const stages = stagesOf(timeline, approvals);
    const needsMe = stages.some((s) => s.approval?.mine);
    const pipeline = (await ado.definitions()).get(build.definition.id) ?? build.definition;
    const token = pipelineToken(await projectId(), pipeline);
    const [canRun = false, canCancel = false] = await allowed([
      { permission: 'queueRuns', token },
      { permission: 'stopRuns', token },
    ]);
    return {
      ...runSummary(build, subjects.get(build.sourceVersion) ?? '', outline(stages), needsMe),
      stages,
      canRun,
      canCancel,
      parameters: Object.fromEntries(
        Object.entries(build.templateParameters ?? {}).map(([name, value]) => [name, String(value)]),
      ),
      changes: runChanges(changes),
      url: `${config.adoBase}/${config.adoProject}/_build/results?buildId=${id}`,
    };
  }

  async function environments(): Promise<Environment[]> {
    const all = await records();
    const liveOf = (e: (typeof all)[number]) =>
      [...e.pipelines].map(([definition, runs]) => ({
        definition,
        live: runs.find((r) => r.state === 'passed' || r.state === 'warning'),
        newest: runs[0],
      }));
    const ids = all.flatMap((e) => liveOf(e).flatMap((p) => (p.live ? [p.live.run] : [])));
    const [definitions, builds] = await Promise.all([
      ado.definitions(),
      ids.length > 0 ? ado.listBuilds({ ids: [...new Set(ids)] }) : [],
    ]);
    const runs = new Map((await summaries(builds)).map((r) => [r.id, r]));
    return all
      .map((e) => ({
        id: e.id,
        name: shortName(e.name),
        deployments: liveOf(e).flatMap(({ definition, live, newest }) => {
          const pipeline = definitions.get(definition);
          if (!pipeline) return [];
          return [
            {
              pipeline: {
                id: pipeline.id,
                name: shortName(pipeline.name),
                repoId: pipeline.repository.id,
              },
              live: (live && runs.get(live.run)) ?? null,
              liveAt: live?.at ?? null,
              latest:
                newest && newest !== live
                  ? { run: newest.run, number: newest.number, state: newest.state }
                  : null,
            },
          ];
        }),
      }))
      .filter((e) => e.deployments.length > 0)
      .sort((a, b) => environmentRank(a.name) - environmentRank(b.name));
  }

  async function forPr(pr: RawPr): Promise<RunSummary[]> {
    const repoId = pr.repository.id;
    if (pr.status === 'abandoned') return [];
    let builds: ado.RawBuild[];
    if (pr.status === 'completed' && pr.closedDate) {
      const from = new Date(Date.parse(pr.closedDate) - MERGE_LEEWAY_MS).toISOString();
      const after = await ado.listBuilds({
        repoId,
        branch: pr.targetRefName,
        from,
        oldestFirst: true,
        top: PAGE,
      });
      const closed = Date.parse(pr.closedDate);
      const carries = (b: ado.RawBuild) =>
        b.sourceVersion === pr.lastMergeCommit?.commitId || Date.parse(b.queueTime) >= closed;
      builds = after.filter(carries);
    } else {
      const branches = [pr.sourceRefName, `refs/pull/${pr.pullRequestId}/merge`];
      const found = await Promise.all(branches.map((branch) => ado.listBuilds({ repoId, branch, top: 20 })));
      builds = found.flat().sort((a, b) => b.id - a.id);
    }
    const first = [...Map.groupBy(builds, (b) => b.definition.id).values()].flatMap(([b]) => b ?? []);
    return summaries(first);
  }

  function alertsFor(runs: RunSummary[], approvals: ado.RawApproval[], known: Known, me: string): Alert[] {
    const alerts: Alert[] = [];
    for (const a of approvals) {
      if (!canAnswer(a) || known.asked.includes(a.id)) continue;
      const run = runs.find((r) => r.id === a.pipeline.owner.id);
      const stage = run?.stages.find((s) => s.state === 'waiting')?.name ?? shortName(a.pipeline.name);
      alerts.push({
        about: `run-${a.pipeline.owner.id}`,
        title: `${stage} needs your approval`,
        body: run ? `${run.pipeline.name} ${run.ref?.name ?? run.number}\n${run.title}` : '',
        path: `/runs/${a.pipeline.owner.id}`,
      });
    }
    for (const run of runs) {
      const unseen = known.states[run.id] === undefined ? run.id > known.newest : true;
      if (run.state !== 'failed' || run.by?.id !== me || !unseen || known.states[run.id] === 'failed')
        continue;
      const stage = run.stages.find((s) => s.state === 'failed')?.name;
      alerts.push({
        about: `run-${run.id}`,
        title: `${run.pipeline.name} failed`,
        body: [stage, run.title].filter(Boolean).join('\n'),
        path: `/runs/${run.id}`,
      });
    }
    return alerts;
  }

  async function poll() {
    const [me, active, recent, approvals] = await Promise.all([
      whoAmI(),
      ado.listBuilds({ active: true }),
      ado.listBuilds({ top: RECENT }),
      ado.pendingApprovals(),
    ]);
    const runs = await summaries(unique([...active, ...recent]), approvals);
    const known = store.get<Known>('runs');
    const alerts = known ? alertsFor(runs, approvals, known, me.id) : [];
    store.set('runs', {
      newest: Math.max(known?.newest ?? 0, ...runs.map((r) => r.id)),
      states: Object.fromEntries(runs.map((r) => [r.id, r.state])),
      asked: approvals.map((a) => a.id),
    } satisfies Known);
    store.set('toApprove', runs.filter((r) => r.needsMe).length);

    const changed = runs.filter((r) => shown.get(r.id) !== JSON.stringify(r));
    shown.clear();
    for (const r of runs) shown.set(r.id, JSON.stringify(r));
    if (changed.length > 0) {
      records.forget();
      events.emit({ type: 'runs' });
      for (const r of changed) events.emit({ type: 'run', id: r.id });
    }
    if (alerts.length > 0) await notify(alerts);
  }

  function refresh(): Promise<void> {
    running ??= poll().finally(() => {
      running = null;
    });
    return running;
  }

  async function act<T>(work: Promise<T>): Promise<T> {
    const result = await work;
    await running?.catch(() => {});
    await refresh().catch((e: Error) => console.error('runs refresh failed:', e.message));
    return result;
  }

  return {
    refresh,
    pipelines,
    list,
    detail,
    environments,
    forPr,
    log: async (id: number, logId: number): Promise<StepLog> => parseLog(await ado.log(id, logId)),
    tags: ado.tags,
    async parameters(pipeline: number, ref: GitRef): Promise<Parameter[]> {
      const definition = (await ado.definitions()).get(pipeline);
      return definition ? parseParameters(await ado.yaml(definition, ref)) : [];
    },
    start: (pipeline: number, ref: GitRef, parameters: Record<string, string>) =>
      act(ado.startRun(pipeline, ref, parameters)),
    cancel: (id: number) => act(ado.cancelBuild(id)),
    retry: (id: number, stage: string, allJobs: boolean) => act(ado.retryStage(id, stage, allJobs)),
    answer: (approval: string, status: 'approved' | 'rejected', comment: string) =>
      act(ado.answerApproval(approval, status, comment)),
  };
}
