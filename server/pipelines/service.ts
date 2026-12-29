import type {
  Environment,
  Following,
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
import { findPr, type PrRef, projectId, rawPr, repositories, whoAmI } from '../ado/api';
import { AdoError } from '../ado/client';
import { shortName } from '../ado/map';
import { allowed, pipelineToken } from '../ado/permissions';
import type { RawPr } from '../ado/raw';
import type { Alert } from '../alerts';
import { cached } from '../cached';
import { config } from '../config';
import type { Events } from '../events';
import { isPartOf } from '../git';
import { mapLimited } from '../limited';
import { oneAtATime } from '../one-at-a-time';
import type { Store } from '../store';
import * as ado from './ado';
import {
  canAnswer,
  deploymentRuns,
  environmentRank,
  isProduction,
  outline,
  parseLog,
  parseParameters,
  runChanges,
  runSummary,
  stagesOf,
} from './map';
import { branchesOf, prOf } from './pr';
import { createWaiting } from './waiting';

const PAGE = 40;
const RECENT = 50;
const CONCURRENCY = 8;
const REMEMBERED_RUNS = 1000;
const MERGE_LEEWAY_MS = 30_000;
const outcome: Partial<Record<RunState, string>> = {
  passed: 'succeeded',
  warning: 'succeeded with issues',
  failed: 'failed',
  canceled: 'was canceled',
};
const isActive = (state: RunState) => state === 'queued' || state === 'waiting' || state === 'running';
const isLive = (state: RunState) => state === 'passed' || state === 'warning';
const isHosted = (d: ado.RawDefinition) => d.repository.type === 'TfsGit';

type Known = { newest: number; states: Record<number, RunState>; asked: string[] };

export type Runs = ReturnType<typeof createRuns>;

export function createRuns(store: Store, notify: (alerts: Alert[]) => Promise<void>, events: Events) {
  const outlines = new Map<number, { changed: string; stages: StageSummary[] }>();
  const shown = new Map<number, string>();
  const apart = new Set<string>();
  const withWaiting = createWaiting(() => events.emit({ type: 'runs' }));
  const records = cached(60_000, async () => {
    const list = await ado.environments();
    return mapLimited(list, CONCURRENCY, async (e) => ({
      ...e,
      pipelines: deploymentRuns(await ado.deployments(e.id)),
    }));
  });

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
    const hosted = [...definitions.values()].filter(isHosted);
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
    const [build, timeline, changes, repos] = await Promise.all([
      ado.build(id),
      ado.timeline(id),
      ado.changes(id).catch(() => []),
      repositories().catch(() => null),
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
    const pr = prOf(build, store, repos?.get(build.repository.id)?.defaultBranch);
    return {
      ...runSummary(build, subjects.get(build.sourceVersion) ?? '', outline(stages), needsMe),
      pr: pr && { id: pr.pullRequestId, title: pr.title },
      stages,
      canRun,
      canCancel,
      parameters: Object.fromEntries(
        Object.entries(build.templateParameters ?? {}).map(([name, value]) => [name, String(value)]),
      ),
      changes: runChanges(changes, repos?.get(build.repository.id)),
      following: store.followed('run').has(id),
      url: `${config.adoBase}/${config.adoProject}/_build/results?buildId=${id}`,
    };
  }

  async function environments(): Promise<Environment[]> {
    const all = await records();
    const liveOf = (e: (typeof all)[number]) =>
      [...e.pipelines].map(([definition, runs]) => ({
        definition,
        live: runs.find((r) => isLive(r.state)),
        newest: runs[0],
      }));
    const ids = all.flatMap((e) => liveOf(e).flatMap((p) => (p.live ? [p.live.run] : [])));
    const [definitions, builds] = await Promise.all([
      ado.definitions(),
      ids.length > 0 ? ado.listBuilds({ ids: [...new Set(ids)] }) : [],
    ]);
    const runs = new Map((await summaries(builds)).map((r) => [r.id, r]));
    const environments = all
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
              waiting: [],
            },
          ];
        }),
      }))
      .filter((e) => e.deployments.length > 0)
      .sort((a, b) => environmentRank(a.name) - environmentRank(b.name));
    const hosted = [...definitions.values()].filter(isHosted);
    return withWaiting(environments, new Set(hosted.map((d) => d.id)));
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
      const found = await Promise.all(
        branchesOf(pr).map((branch) => ado.listBuilds({ repoId, branch, top: 20 })),
      );
      const head = pr.lastMergeSourceCommit?.commitId ?? '';
      const all = found.flat().sort((a, b) => b.id - a.id);
      const current = await Promise.all(all.map((b) => ado.hasBuilt(b, head)));
      builds = all.filter((_, i) => current[i]);
    }
    const first = [...Map.groupBy(builds, (b) => b.definition.id).values()].flatMap(([b]) => b ?? []);
    return summaries(first);
  }

  const production = async () => (await records()).filter((e) => isProduction(shortName(e.name)));

  async function holds(repoId: string, head: string, commit: string): Promise<boolean> {
    const key = `${head} ${commit}`;
    if (apart.has(key)) return false;
    try {
      const found = await isPartOf(repoId, commit, head);
      if (!found) apart.add(key);
      return found;
    } catch (e) {
      console.error(`comparing ${commit} with ${head} failed:`, (e as Error).message);
      return false;
    }
  }

  async function firstProductionRun(pr: RawPr): Promise<RunSummary | null> {
    const merge = pr.lastMergeCommit?.commitId;
    if (pr.status !== 'completed' || !pr.closedDate || !merge) return null;
    const repoId = pr.repository.id;
    const since = Date.parse(pr.closedDate) - MERGE_LEEWAY_MS;
    const [environments, definitions] = await Promise.all([production(), ado.definitions()]);
    const deployed = environments
      .flatMap((e) => [...e.pipelines])
      .filter(([definition]) => definitions.get(definition)?.repository.id === repoId)
      .flatMap(([, runs]) => runs)
      .filter((r) => isLive(r.state) && Date.parse(r.at) >= since)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    if (deployed.length === 0) return null;
    const builds = await ado.listBuilds({ ids: [...new Set(deployed.map((d) => d.run))] });
    for (const { run, stages } of deployed) {
      const build = builds.find((b) => b.id === run);
      if (!build || !(await holds(repoId, build.sourceVersion, merge))) continue;
      const [summary] = await summaries([build]);
      if (!summary) continue;
      const own = summary.stages.filter((s) => stages.includes(s.ref) || stages.includes(s.name));
      const states = own.length > 0 ? own.map((s) => s.state) : [summary.state];
      if (!states.some(isActive)) return summary;
    }
    return null;
  }

  function unfollow(kind: 'run' | 'pr', id: number): boolean {
    const followed = store.unfollow(kind, id);
    if (followed) events.emit({ type: kind, id });
    return followed;
  }

  async function followRun(id: number) {
    store.follow('run', id);
    try {
      const { status } = await ado.build(id);
      if (status === 'completed') throw new AdoError('This run has already finished', 409);
    } catch (e) {
      store.unfollow('run', id);
      throw e;
    }
    events.emit({ type: 'run', id });
  }

  async function refusal(ref: PrRef): Promise<string | null> {
    const [pr, environments] = await Promise.all([rawPr(ref), ado.environments()]);
    if (pr.status === 'abandoned') return 'This pull request is abandoned';
    if (!environments.some((e) => isProduction(shortName(e.name))))
      return 'This project has no production environment';
    return (await firstProductionRun(pr)) ? 'This pull request is already in production' : null;
  }

  const following = async (ref: PrRef): Promise<Following> => ({
    following: store.followed('pr').has(ref.id),
    canFollow: await refusal(ref).then(
      (why) => why === null,
      () => false,
    ),
  });

  async function followPr(ref: PrRef) {
    const why = await refusal(ref);
    if (why) throw new AdoError(why, 409);
    store.follow('pr', ref.id);
    events.emit({ type: 'pr', id: ref.id });
  }

  async function arrival(id: number): Promise<Alert[]> {
    try {
      const pr = await findPr(id);
      if (pr.status === 'abandoned') unfollow('pr', id);
      const run = await firstProductionRun(pr);
      if (!run || !unfollow('pr', id)) return [];
      return [
        {
          about: `pr-${id}`,
          title: 'Deployed to production',
          body: `${pr.title}\n${run.pipeline.name} ${run.ref?.name ?? run.number}`,
          path: `/runs/${run.id}`,
        },
      ];
    } catch (e) {
      if (e instanceof AdoError && e.status === 404) unfollow('pr', id);
      else console.error(`following pull request ${id} failed:`, (e as Error).message);
      return [];
    }
  }

  function finished(run: RunSummary): Alert {
    const stage = run.stages.find((s) => s.state === 'failed')?.name;
    return {
      about: `run-${run.id}`,
      title: `${run.pipeline.name} ${outcome[run.state] ?? 'finished'}`,
      body: [stage, run.title].filter(Boolean).join('\n'),
      path: `/runs/${run.id}`,
    };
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
      alerts.push(finished(run));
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
    const listed = unique([...active, ...recent]);
    const unlisted = [...store.followed('run')].filter((id) => !listed.some((b) => b.id === id));
    const found = unlisted.length > 0 ? await ado.listBuilds({ ids: unlisted }) : [];
    const runs = await summaries([...listed, ...found], approvals);
    for (const id of unlisted) if (!found.some((b) => b.id === id)) unfollow('run', id);
    const followed = store.followed('run');
    const ended = runs.filter((r) => followed.has(r.id) && !isActive(r.state) && unfollow('run', r.id));
    const others = runs.filter((r) => !ended.includes(r));
    const known = store.get<Known>('runs');
    const alerts = [...(known ? alertsFor(others, approvals, known, me.id) : []), ...ended.map(finished)];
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
    const arrivals = (await mapLimited([...store.followed('pr')], CONCURRENCY, arrival)).flat();
    if (arrivals.length > 0) await notify(arrivals);
  }

  const refresh = oneAtATime(poll);

  async function act<T>(work: Promise<T>): Promise<T> {
    const result = await work;
    await refresh.settled();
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
    following,
    followRun,
    followPr,
    unfollow,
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
