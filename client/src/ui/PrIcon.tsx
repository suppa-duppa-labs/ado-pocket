import { IssueDraftIcon } from '@primer/octicons-react';
import type { PrSummary } from '../../../shared/types';

const OPEN =
  'M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354Z';
const COMPLETED =
  'M5.45 5.154A4.25 4.25 0 0 0 9.25 7.5h1.378a2.251 2.251 0 1 1 0 1.5H9.25A5.734 5.734 0 0 1 5 7.123v3.505a2.25 2.25 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.95-.218Z';
const ABANDONED =
  'M3.25 1A2.25 2.25 0 0 1 4 5.372v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.251 2.251 0 0 1 3.25 1ZM8.87 4.38L11.25 6.76 13.63 4.38A.875 .875 0 0 1 14.87 5.62L12.49 8 14.87 10.38A.875 .875 0 0 1 13.63 11.62L11.25 9.24 8.87 11.62A.875 .875 0 0 1 7.63 10.38L10.01 8 7.63 5.62A.875 .875 0 0 1 8.87 4.38Z';

type ShapeProps = { path: string; size: number; tone: string; label: string };

const Shape = ({ path, size, tone, label }: ShapeProps) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="currentColor"
    className={`octicon ${tone}`}
    role="img"
    aria-label={label}
  >
    <path d={path} />
  </svg>
);

export function PrIcon({ pr, size = 16 }: { pr: Pick<PrSummary, 'status' | 'isDraft'>; size?: number }) {
  if (pr.status === 'completed')
    return <Shape path={COMPLETED} size={size} tone="tone-merged" label="Completed" />;
  if (pr.status === 'abandoned')
    return <Shape path={ABANDONED} size={size} tone="tone-bad" label="Abandoned" />;
  if (pr.isDraft) return <IssueDraftIcon size={size} className="tone-muted" aria-label="Draft" />;
  return <Shape path={OPEN} size={size} tone="tone-good" label="Open" />;
}
