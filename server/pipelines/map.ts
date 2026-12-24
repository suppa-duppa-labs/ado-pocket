import type {
  Approval,
  GitRef,
  Job,
  LogLine,
  Parameter,
  RunChange,
  RunState,
  RunSummary,
  Stage,
  StageSummary,
  Step,
  StepLog,
} from '../../shared/types';
import { person, shortName } from '../ado/map';
import type { RawApproval, RawBuild, RawDeployment, RawRecord } from './ado';

const SERVICE_ACCOUNT = /-0000-8888-8000-/;
const DEFAULT_NUMBER = /^\d{8}\.\d+$/;
const MERGED = /^Merged PR (\d+): /;
const DEFAULT_STAGE = '__default';
const DEFAULT_JOB = 'Job';

const finished: Record<string, RunState> = {
  succeeded: 'passed',
  succeededWithIssues: 'warning',
  partiallySucceeded: 'warning',
  failed: 'failed',
  abandoned: 'failed',
  canceled: 'canceled',
  skipped: 'skipped',
};

export function gitRef(ref: string): GitRef | null {
  if (ref.startsWith('refs/tags/')) return { name: ref.slice(10), tag: true };
  if (ref.startsWith('refs/heads/')) return { name: ref.slice(11), tag: false };
  return null;
}

const recordState = (r: Pick<RawRecord, 'state' | 'result'>): RunState => {
  if (r.state === 'completed') return finished[r.result ?? 'succeeded'] ?? 'passed';
  return r.state === 'inProgress' ? 'running' : 'queued';
};

const byOrder = (a: RawRecord, b: RawRecord) =>
  (a.order ?? 0) - (b.order ?? 0) || (a.startTime ?? '').localeCompare(b.startTime ?? '');

const timed = (r: RawRecord) => ({
  state: recordState(r),
  startedAt: r.startTime,
  finishedAt: r.finishTime,
});

const step = (r: RawRecord): Step => ({
  id: r.id,
  name: r.name,
  ...timed(r),
  log: r.log?.id ?? null,
  errors: (r.issues ?? []).filter((i) => i.type === 'error').map((i) => i.message),
});

export function stagesOf(records: RawRecord[], approvals: RawApproval[]): Stage[] {
  const children = Map.groupBy(records.toSorted(byOrder), (r) => r.parentId ?? '');
  const under = (id: string, type: string) => (children.get(id) ?? []).filter((r) => r.type === type);
  const jobs = (stage: RawRecord): Job[] =>
    under(stage.id, 'Phase').flatMap((phase) =>
      under(phase.id, 'Job').map((job) => ({
        id: job.id,
        name: job.name === DEFAULT_JOB && phase.name !== DEFAULT_JOB ? phase.name : job.name,
        ...timed(job),
        steps: under(job.id, 'Task').map(step),
      })),
    );
  return under('', 'Stage').map((stage) => {
    const gate = under(stage.id, 'Checkpoint')
      .flatMap((c) => under(c.id, 'Checkpoint.Approval'))
      .find((r) => r.state !== 'completed');
    const raw = gate && approvals.find((a) => a.id === gate.id);
    return {
      ref: stage.identifier ?? stage.name,
      name: stage.name === DEFAULT_STAGE ? '' : stage.name,
      ...timed(stage),
      ...(gate ? { state: 'waiting' as const } : {}),
      attempt: stage.attempt,
      jobs: jobs(stage),
      approval: raw ? approval(raw) : null,
    };
  });
}

const approval = (a: RawApproval): Approval => ({
  id: a.id,
  instructions: a.instructions ?? '',
  mine: canAnswer(a),
  approvers: (a.steps ?? []).map((s) => person(s.assignedApprover).name),
});

export const canAnswer = (a: RawApproval) => /\bupdate\b/i.test(a.permissions ?? '');

export const outline = (stages: Stage[]): StageSummary[] =>
  stages.filter((s) => s.name).map(({ ref, name, state }) => ({ ref, name, state }));

export function buildState(b: RawBuild, stages: StageSummary[]): RunState {
  if (b.status === 'completed') return finished[b.result ?? 'succeeded'] ?? 'passed';
  if (b.status === 'notStarted' || b.status === 'postponed') return 'queued';
  const waiting = stages.some((s) => s.state === 'waiting');
  return waiting && !stages.some((s) => s.state === 'running') ? 'waiting' : 'running';
}

function title(b: RawBuild, subject: string): string {
  if (!DEFAULT_NUMBER.test(b.buildNumber)) return b.buildNumber;
  return b.triggerInfo?.scheduleName ?? (subject.replace(MERGED, '') || shortName(b.definition.name));
}

export function runSummary(
  b: RawBuild,
  subject: string,
  stages: StageSummary[],
  needsMe: boolean,
): RunSummary {
  const by = b.requestedFor && !SERVICE_ACCOUNT.test(b.requestedFor.id) ? person(b.requestedFor) : null;
  return {
    id: b.id,
    number: b.buildNumber,
    pipeline: { id: b.definition.id, name: shortName(b.definition.name), repoId: b.repository.id },
    title: title(b, subject),
    ref: gitRef(b.sourceBranch),
    sha: b.sourceVersion,
    state: buildState(b, stages),
    by,
    queuedAt: b.queueTime,
    startedAt: b.startTime ?? null,
    finishedAt: b.finishTime ?? null,
    stages,
    needsMe,
  };
}

export function runChanges(
  raw: { id: string; message: string; author?: { displayName: string } }[],
): RunChange[] {
  const all = raw.map((c): RunChange => {
    const pr = MERGED.exec(c.message);
    return {
      sha: c.id,
      subject: c.message.replace(MERGED, ''),
      author: person({ id: '', displayName: c.author?.displayName ?? '' }).name,
      pr: pr ? Number(pr[1]) : null,
    };
  });
  const merges = all.filter((c) => c.pr !== null);
  return merges.length > 0 ? merges : all;
}

export type DeploymentRun = { run: number; number: string; state: RunState; at: string };

export function deploymentRuns(records: RawDeployment[]): Map<number, DeploymentRun[]> {
  const newestFirst = records.toSorted((a, b) => b.id - a.id);
  const pipelines = new Map<number, DeploymentRun[]>();
  for (const [definition, own] of Map.groupBy(newestFirst, (r) => r.definition.id)) {
    const runs = [...Map.groupBy(own, (r) => r.owner.id)].map(([run, attempts]): DeploymentRun => {
      const jobs = [...Map.groupBy(attempts, (r) => `${r.stageName}/${r.jobName}`).values()].flatMap(
        ([latest]) => latest ?? [],
      );
      const states = jobs.map((r): RunState => (r.result ? (finished[r.result] ?? 'passed') : 'running'));
      const worst = (['running', 'failed', 'canceled', 'warning'] as const).find((s) => states.includes(s));
      const [newest] = jobs;
      return {
        run,
        number: newest?.owner.name ?? '',
        state: worst ?? 'passed',
        at: newest?.finishTime ?? newest?.queueTime ?? '',
      };
    });
    pipelines.set(definition, runs);
  }
  return pipelines;
}

const LOG_LINES = 20_000;
const TIMESTAMP = /^\d{4}-\d\d-\d\dT[\d:.]+Z ?/;
const MARKER = /^##\[(\w+)\]/;
const kinds: Record<string, LogLine[1]> = {
  section: 'section',
  group: 'section',
  command: 'command',
  error: 'error',
  warning: 'warning',
};

export function parseLog(text: string): StepLog {
  const lines = text
    .replace(/\r?\n$/, '')
    .split('\n')
    .map((line): LogLine | null => {
      const body = (line.replace(TIMESTAMP, '').replace(/\r+$/, '').split('\r').at(-1) ?? '').trimEnd();
      if (body.startsWith('[command]')) return [body.slice(9), 'command'];
      const marker = MARKER.exec(body)?.[1];
      if (!marker) return [body];
      if (marker === 'endgroup') return null;
      const kind = kinds[marker];
      return kind ? [body.replace(MARKER, ''), kind] : [body.replace(MARKER, '')];
    })
    .filter((line) => line !== null);
  const skipped = Math.max(0, lines.length - LOG_LINES);
  return { lines: lines.slice(skipped), skipped };
}

type YamlParameter = {
  name?: string;
  displayName?: string;
  type?: string;
  default?: unknown;
  values?: unknown[];
};

export function parseParameters(source: string): Parameter[] {
  const block = /^parameters:.*\n(?:(?:[ \t#-].*)?\n)*/m.exec(`${source}\n`)?.[0];
  if (!block) return [];
  const { parameters } = Bun.YAML.parse(block) as { parameters: YamlParameter[] | null };
  if (!Array.isArray(parameters)) return [];
  return parameters.flatMap((p): Parameter[] => {
    if (!p.name || !['string', 'number', 'boolean', undefined].includes(p.type)) return [];
    const choices = (p.values ?? []).map(String);
    return [
      {
        name: p.name,
        label: p.displayName ?? p.name,
        kind:
          choices.length > 0
            ? 'choice'
            : p.type === 'boolean'
              ? 'boolean'
              : p.type === 'number'
                ? 'number'
                : 'text',
        initial: p.default === undefined || p.default === null ? '' : String(p.default),
        choices,
      },
    ];
  });
}
