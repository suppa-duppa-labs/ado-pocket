import { SyncIcon } from '@primer/octicons-react';
import { type ReactNode, useRef, useState } from 'react';

const TRIGGER = 72;

type Props = { onRefresh: () => Promise<unknown>; children: ReactNode; className?: string };

export function PullRefresh({ onRefresh, children, className = '' }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const spinner = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);

  const pulled = () => Math.max(0, -(scroller.current?.scrollTop ?? 0));
  const follow = () => {
    if (busy) return;
    const progress = Math.min(1, pulled() / TRIGGER);
    spinner.current?.style.setProperty('--pull', String(progress));
  };
  const release = async () => {
    if (busy || pulled() < TRIGGER) return;
    setBusy(true);
    try {
      await onRefresh();
    } catch {
      setBusy(false);
      return;
    }
    setBusy(false);
    spinner.current?.style.setProperty('--pull', '0');
  };

  return (
    <div
      ref={scroller}
      className={`scroll ${className}`}
      onScroll={follow}
      onTouchEnd={release}
      data-refreshing={busy || undefined}
    >
      <div className="pull-spinner" ref={spinner} aria-hidden="true">
        <SyncIcon />
      </div>
      {children}
    </div>
  );
}
