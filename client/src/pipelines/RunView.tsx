import {
  ChevronDownIcon,
  ClockIcon,
  GitPullRequestIcon,
  KebabHorizontalIcon,
  StopwatchIcon,
  TagIcon,
} from '@primer/octicons-react';
import { useRef } from 'react';
import type { Job, RunDetail, Stage, Step } from '../../../shared/types';
import { isActive } from '../api';
import { fullDate, runLabel, since, took } from '../format';
import { Section } from '../pr/Details';
import { linkItem, prRowMenu } from '../pr/PrMenu';
import { paths, useRoute } from '../router';
import { useKept, useKeptPlace } from '../turning';
import { Avatar, RunIcon } from '../ui/bits';
import { usePhone, useTick } from '../ui/hooks';
import { Link } from '../ui/Link';
import { Menu, type MenuItem } from '../ui/Menu';
import type { RunSeed } from './NewRun';

export type RunDialog =
  { kind: 'approved' | 'rejected'; stage: Stage } | { kind: 'rerun'; stage: Stage } | { kind: 'cancel' };

const waitingStages = (run: RunDetail) => run.stages.filter((s) => s.approval);
export const stageName = (run: RunDetail, stage: Stage) => stage.name || run.pipeline.name;
const isDone = (s: Stage) => !isActive(s.state) && s.state !== 'skipped';

type MenuProps = { run: RunDetail; onDialog: (d: RunDialog) => void; onRunAgain: (seed: RunSeed) => void };

export function RunMenu({ run, onDialog, onRunAgain }: MenuProps) {
  const { ref } = run;
  const again: MenuItem[] =
    ref && run.canRun
      ? [
          {
            label: 'Run again',
            onSelect: () => onRunAgain({ pipeline: run.pipeline.id, ref, parameters: run.parameters }),
          },
        ]
      : [];
  const done = run.canRun ? run.stages.filter(isDone) : [];
  const items: MenuItem[] = [
    ...again,
    ...done.map((stage) => ({
      label: `Rerun ${stageName(run, stage)}`,
      onSelect: () => onDialog({ kind: 'rerun', stage }),
    })),
    ...(again.length > 0 || done.length > 0 ? (['divider'] as const) : []),
    linkItem(run.url),
    { label: 'Open in Azure DevOps', onSelect: () => window.open(run.url, '_blank', 'noreferrer') },
    ...(isActive(run.state) && run.canCancel
      ? ([
          'divider',
          { label: 'Cancel run', danger: true, onSelect: () => onDialog({ kind: 'cancel' }) },
        ] satisfies MenuItem[])
      : []),
  ];
  return (
    <Menu title="Run" items={items} className="icon-button" align="end">
      <KebabHorizontalIcon size={20} />
    </Menu>
  );
}

type ActionsProps = { run: RunDetail; className: string; onDialog: (d: RunDialog) => void };

export function RunActions({ run, className, onDialog }: ActionsProps) {
  const button = usePhone() ? 'button big' : 'button';
  const mine = run.stages.find((s) => s.approval?.mine);
  const stopped = run.stages.find((s) => s.state === 'failed' || s.state === 'canceled');
  if (mine) {
    return (
      <footer className={className}>
        <button type="button" className={button} onClick={() => onDialog({ kind: 'rejected', stage: mine })}>
          Reject
        </button>
        <button
          type="button"
          className={`${button} primary`}
          onClick={() => onDialog({ kind: 'approved', stage: mine })}
        >
          Approve
        </button>
      </footer>
    );
  }
  if (!stopped || isActive(run.state) || !run.canRun) return null;
  return (
    <footer className={className}>
      <button type="button" className={button} onClick={() => onDialog({ kind: 'rerun', stage: stopped })}>
        <span className="ellipsis">Rerun {stageName(run, stopped)}</span>
      </button>
    </footer>
  );
}

export function RunHead({ run }: { run: RunDetail }) {
  useTick(isActive(run.state));
  const { pr } = useRoute();
  return (
    <>
      <h1>{run.title}</h1>
      <p className="byline">
        <span className="state">
          <RunIcon state={run.state} />
          {runLabel[run.state]}
        </span>
        {run.by && (
          <>
            <Avatar person={run.by} />
            <span>{run.by.name}</span>
          </>
        )}
        <time title={fullDate(run.queuedAt)}>{since(run.queuedAt)}</time>
        {run.startedAt && (
          <span className="took">
            <StopwatchIcon aria-label="Took" /> {took(run.startedAt, run.finishedAt)}
          </span>
        )}
        <span className="branches">
          {run.ref && (
            <code>
              {run.ref.tag && <TagIcon size={12} aria-label="Tag" />} {run.ref.name}
            </code>
          )}
          <code>{run.sha.slice(0, 8)}</code>
        </span>
      </p>
      {run.pr && (
        <Link className="run-pr" to={paths.pr(run.pr.id)} over={pr !== run.pr.id}>
          <GitPullRequestIcon />
          <span className="ellipsis">
            #{run.pr.id} {run.pr.title}
          </span>
        </Link>
      )}
      {waitingStages(run).map((stage) => (
        <div key={stage.ref} className="notice">
          <ClockIcon className="tone-warn" />
          <div>
            <strong>{stageName(run, stage)}</strong> is waiting for {stage.approval?.approvers.join(', ')}
            {stage.approval?.instructions && <p className="tone-muted">{stage.approval.instructions}</p>}
          </div>
        </div>
      ))}
    </>
  );
}

const failures = (run: RunDetail) =>
  run.stages.flatMap((stage) =>
    stage.jobs.flatMap((job) =>
      job.steps.filter((s) => s.errors.length > 0).map((step) => ({ stage, step })),
    ),
  );

export function RunErrors({ run }: { run: RunDetail }) {
  const { pr } = useRoute();
  return failures(run).map(({ stage, step }) => (
    <Link key={step.id} className="run-error" to={paths.log(run.id, step.id, pr)}>
      <span className="run-error-name">
        <RunIcon state={step.state} />
        <strong className="ellipsis">{step.name}</strong>
        <span className="ellipsis tone-muted">{stage.name}</span>
      </span>
      <code>{step.errors.join('\n')}</code>
    </Link>
  ));
}

export function RunFacts({ run }: { run: RunDetail }) {
  const parameters = Object.entries(run.parameters);
  return (
    <>
      {run.changes.length > 0 && (
        <Section title="Changes">
          <ul>
            {run.changes.map((c) => (
              <li key={c.sha}>
                {c.pr ? (
                  <Link
                    {...(c.link && prRowMenu(c.subject, c.link))}
                    className="clamp"
                    to={paths.pr(c.pr)}
                    over
                  >
                    #{c.pr} {c.subject}
                  </Link>
                ) : (
                  <span className="clamp">{c.subject}</span>
                )}
                <span className="tone-muted">{c.author}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {parameters.length > 0 && (
        <Section title="Parameters">
          <ul>
            {parameters.map(([name, value]) => (
              <li key={name}>
                <span className="clamp">{name}</span>
                <code>{value}</code>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

type TreeProps = { run: RunDetail; selected: string | null };

export function StageTree({ run, selected }: TreeProps) {
  useTick(isActive(run.state));
  const stages = useRef<HTMLDivElement>(null);
  useKeptPlace(`stages/${run.id}`, stages);
  if (run.stages.length === 0) return <p className="empty">{runLabel[run.state]}</p>;
  return (
    <div className="stages" ref={stages}>
      {run.stages.map((stage) => (
        <StageBlock key={stage.ref} run={run} stage={stage} selected={selected} />
      ))}
    </div>
  );
}

const isQuiet = ({ state }: Stage | Job) => state === 'passed' || state === 'canceled' || state === 'skipped';

function StageBlock({ run, stage, selected }: TreeProps & { stage: Stage }) {
  const [toggled, setToggled] = useKept<boolean | null>(`stage/${run.id}/${stage.ref}`, null);
  const jobs = stage.jobs.filter((j) => j.steps.length > 0 || stage.jobs.length > 1);
  const holdsSelected = jobs.some((j) => j.steps.some((s) => s.id === selected));
  const open = jobs.length > 0 && (toggled ?? (holdsSelected || !isQuiet(stage) || run.stages.length === 1));
  const rows = jobs.map((job) => (
    <JobRows key={job.id} run={run} job={job} named={jobs.length > 1} selected={selected} />
  ));
  if (!stage.name) return <section className="stage">{rows}</section>;
  return (
    <section className="stage">
      <h3>
        <button
          type="button"
          aria-expanded={jobs.length > 0 ? open : undefined}
          disabled={jobs.length === 0}
          onClick={() => setToggled(!open)}
        >
          <ChevronDownIcon className="twist" />
          <RunIcon state={stage.state} />
          <span className="ellipsis">{stage.name}</span>
          <span className="took">{took(stage.startedAt, stage.finishedAt)}</span>
        </button>
      </h3>
      {open && rows}
    </section>
  );
}

function JobRows({ run, job, named, selected }: TreeProps & { job: Job; named: boolean }) {
  const [toggled, setToggled] = useKept<boolean | null>(`job/${run.id}/${job.id}`, null);
  const holdsSelected = job.steps.some((s) => s.id === selected);
  const open = job.steps.length > 0 && (!named || (toggled ?? (holdsSelected || !isQuiet(job))));
  return (
    <div className="job">
      {named && (
        <h4>
          <button
            type="button"
            aria-expanded={job.steps.length > 0 ? open : undefined}
            disabled={job.steps.length === 0}
            onClick={() => setToggled(!open)}
          >
            <ChevronDownIcon className="twist" />
            <RunIcon state={job.state} />
            <span className="ellipsis">{job.name}</span>
            <span className="took">{took(job.startedAt, job.finishedAt)}</span>
          </button>
        </h4>
      )}
      {open && (
        <ul>
          {job.steps.map((step) => (
            <StepRow key={step.id} run={run} step={step} selected={step.id === selected} />
          ))}
        </ul>
      )}
    </div>
  );
}

function StepRow({ run, step, selected }: { run: RunDetail; step: Step; selected: boolean }) {
  const { pr } = useRoute();
  return (
    <li>
      <Link
        className="step-row"
        to={paths.log(run.id, step.id, pr)}
        aria-current={selected || undefined}
        data-state={step.state}
      >
        <RunIcon state={step.state} />
        <span className="ellipsis">{step.name}</span>
        <span className="took">{took(step.startedAt, step.finishedAt)}</span>
      </Link>
    </li>
  );
}
