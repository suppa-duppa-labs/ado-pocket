import { useLayoutEffect, useMemo, useRef } from 'react';
import type { LogLine, RunDetail, RunState } from '../../../shared/types';
import { isActive, useStepLog } from '../api';
import { plural, took } from '../format';
import { Bones, Failure, RunIcon } from '../ui/bits';
import { useTick } from '../ui/hooks';

export function findStep(run: RunDetail | undefined, id: string | null) {
  for (const stage of run?.stages ?? []) {
    for (const job of stage.jobs) {
      const step = job.steps.find((s) => s.id === id);
      if (step) return { stage, step };
    }
  }
  return null;
}

type Block = { kind: LogLine[1]; text: string };

function blocksOf(lines: LogLine[]): Block[] {
  const blocks: Block[] = [];
  for (const [text, kind] of lines) {
    const last = blocks.at(-1);
    if (last && last.kind === kind) last.text += `\n${text}`;
    else blocks.push({ kind, text });
  }
  return blocks;
}

const noLog: Partial<Record<RunState, string>> = {
  running: 'The log appears when this step finishes',
  queued: 'Not started',
  skipped: 'Skipped',
};

export function StepLog({ run, step: id }: { run: RunDetail; step: string }) {
  const step = findStep(run, id)?.step;
  const query = useStepLog(run.id, step?.log ?? null, step ? isActive(step.state) : false);
  const blocks = useMemo(() => blocksOf(query.data?.lines ?? []), [query.data]);
  const scroller = useRef<HTMLDivElement>(null);
  const failed = step?.state === 'failed';
  const loaded = query.data !== undefined;
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !loaded || !failed) return;
    const error = el.querySelector('[data-kind="error"]');
    if (error) error.scrollIntoView({ block: 'center' });
    else el.scrollTop = el.scrollHeight;
  }, [loaded, failed]);

  if (!step) return <p className="empty">This step is no longer part of the run</p>;
  if (step.log === null) return <p className="empty">{noLog[step.state] ?? 'No log'}</p>;
  if (query.isError && !query.data) return <Failure error={query.error} onRetry={query.refetch} />;
  if (!query.data) return <Bones rows={18} />;
  return (
    <div className="scroll log" ref={scroller}>
      {query.data.skipped > 0 && (
        <p className="log-skipped">{plural(query.data.skipped, 'earlier line')} not shown</p>
      )}
      {blocks.map((b, i) => (
        <pre key={i} data-kind={b.kind}>
          {b.text}
        </pre>
      ))}
    </div>
  );
}

export function StepTitle({ run, step: id }: { run: RunDetail; step: string }) {
  const found = findStep(run, id);
  useTick(found ? isActive(found.step.state) : false);
  if (!found) return null;
  const { step, stage } = found;
  return (
    <>
      <RunIcon state={step.state} />
      <strong className="ellipsis">{step.name}</strong>
      {stage.name && <span className="ellipsis tone-muted">{stage.name}</span>}
      <span className="spacer" />
      <span className="took">{took(step.startedAt, step.finishedAt)}</span>
    </>
  );
}
