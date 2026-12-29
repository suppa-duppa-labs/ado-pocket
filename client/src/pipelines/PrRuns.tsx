import { Fragment } from 'react';
import type { RunDetail } from '../../../shared/types';
import { usePrRuns } from '../api';
import { paths, type Route } from '../router';
import { Bones, Failure, RunIcon } from '../ui/bits';
import { Link } from '../ui/Link';
import { StageTree } from './RunView';

type Props = { pr: number; run: RunDetail | undefined; route: Pick<Route, 'run' | 'step' | 'test'> };

/** The runs of a pull request, with the steps of the one that is open. That one can be of an earlier version. */
export function PrRuns({ pr, run: open, route }: Props) {
  const query = usePrRuns(pr);
  const runs = query.data ?? [];
  const isListed = runs.some((r) => r.id === open?.id);
  const shown = open && !isListed ? [open, ...runs] : runs;
  if (shown.length === 0) {
    if (query.isError) return <Failure error={query.error} onRetry={query.refetch} />;
    return query.isPending ? <Bones rows={4} /> : <p className="empty">No pipelines</p>;
  }
  return shown.map((r) => {
    const { id, state, pipeline, number } = r.id === open?.id ? open : r;
    const isSummary = id === route.run && route.step === null && route.test === null;
    return (
      <Fragment key={id}>
        <Link className="conversation-row" to={paths.run(id, pr)} aria-current={isSummary || undefined}>
          <RunIcon state={state} />
          <span className="ellipsis">{pipeline.name}</span>
          <span className="ellipsis tone-muted">{number}</span>
        </Link>
        {id === open?.id && <StageTree run={open} selected={route.step} />}
      </Fragment>
    );
  });
}
