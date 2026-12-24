import {
  AlertFillIcon,
  CheckCircleFillIcon,
  CheckIcon,
  CircleIcon,
  CircleSlashIcon,
  ClockIcon,
  DotFillIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  type Icon,
  SkipIcon,
  StopIcon,
  XCircleFillIcon,
} from '@primer/octicons-react';
import { type ReactNode, useState } from 'react';
import type { CheckState, Person, PrSummary, RunState, Vote } from '../../../shared/types';
import { checkLabel, runLabel, voteLabel } from '../format';

export function Avatar({ person, size = 20 }: { person: Person; size?: number }) {
  const [failed, setFailed] = useState(false);
  const initials = person.name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('');
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.4 }} title={person.name}>
      {failed ? (
        initials
      ) : (
        <img
          src={`/api/avatars/${person.id}`}
          width={size}
          height={size}
          alt=""
          loading="lazy"
          onError={() => setFailed(true)}
        />
      )}
    </span>
  );
}

export function PrIcon({ pr, size = 16 }: { pr: Pick<PrSummary, 'status' | 'isDraft'>; size?: number }) {
  if (pr.status === 'completed')
    return <GitMergeIcon size={size} className="tone-merged" aria-label="Completed" />;
  if (pr.status === 'abandoned') {
    return <GitPullRequestClosedIcon size={size} className="tone-bad" aria-label="Abandoned" />;
  }
  if (pr.isDraft) return <GitPullRequestDraftIcon size={size} className="tone-muted" aria-label="Draft" />;
  return <GitPullRequestIcon size={size} className="tone-good" aria-label="Open" />;
}

export function VoteIcon({ vote }: { vote: Vote }) {
  if (vote >= 5) return <CheckCircleFillIcon className="tone-good" aria-label={voteLabel[vote]} />;
  if (vote === -5) return <ClockIcon className="tone-warn" aria-label={voteLabel[vote]} />;
  if (vote === -10) return <XCircleFillIcon className="tone-bad" aria-label={voteLabel[vote]} />;
  return <DotFillIcon className="tone-faint" aria-label={voteLabel[vote]} />;
}

export function CheckIconFor({ state }: { state: CheckState }) {
  if (state === 'passed') return <CheckCircleFillIcon className="tone-good" aria-label={checkLabel[state]} />;
  if (state === 'failed') return <XCircleFillIcon className="tone-bad" aria-label={checkLabel[state]} />;
  if (state === 'running') return <DotFillIcon className="tone-warn pulse" aria-label={checkLabel[state]} />;
  return <CircleSlashIcon className="tone-muted" aria-label={checkLabel[state]} />;
}

const runIcons: Record<RunState, [icon: Icon, tone: string]> = {
  queued: [CircleIcon, 'tone-faint'],
  waiting: [ClockIcon, 'tone-warn'],
  running: [DotFillIcon, 'tone-warn pulse'],
  passed: [CheckCircleFillIcon, 'tone-good'],
  warning: [AlertFillIcon, 'tone-warn'],
  failed: [XCircleFillIcon, 'tone-bad'],
  canceled: [StopIcon, 'tone-muted'],
  skipped: [SkipIcon, 'tone-faint'],
};

export function RunIcon({ state, size = 16, label }: { state: RunState; size?: number; label?: string }) {
  const [Icon, tone] = runIcons[state];
  return <Icon size={size} className={tone} aria-label={label ?? runLabel[state]} />;
}

export function Checkbox({
  checked,
  mixed,
  label,
  onChange,
}: {
  checked: boolean;
  mixed?: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={mixed ? 'mixed' : checked}
      aria-label={label}
      className="checkbox"
      onClick={(e) => {
        e.stopPropagation();
        onChange(!checked);
      }}
    >
      <span>{mixed ? <i /> : checked ? <CheckIcon size={12} /> : null}</span>
    </button>
  );
}

export function Switch({
  checked,
  label,
  disabled,
  onChange,
}: {
  checked: boolean;
  label: string;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="row switch-row">
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        aria-checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Failure({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div className="failure" role="alert">
      <p>{error.message}</p>
      <button type="button" className="button" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

export function Bones({ rows = 8 }: { rows?: number }) {
  return (
    <div className="bones" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} style={{ width: `${90 - ((i * 37) % 45)}%` }} />
      ))}
    </div>
  );
}
