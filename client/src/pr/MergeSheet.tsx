import { AlertIcon, SyncIcon } from '@primer/octicons-react';
import { useRef, useState } from 'react';
import type { MergeStrategy, PrDetail } from '../../../shared/types';
import { usePrAction } from '../api';
import { strategyLabel } from '../format';
import { CheckIconFor, Switch } from '../ui/bits';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { toast } from '../ui/Toast';

const strategies = Object.keys(strategyLabel) as MergeStrategy[];

export const unmet = (pr: PrDetail) => pr.checks.filter((c) => c.blocking && c.state !== 'passed');

export function MergeSheet({ pr, onClose }: { pr: PrDetail; onClose: () => void }) {
  const act = usePrAction(pr.id);
  const sheet = useRef<SheetHandle>(null);
  const [strategy, setStrategy] = useState(pr.completion.strategy);
  const [deleteSource, setDeleteSource] = useState(pr.completion.deleteSource);
  const [transitionWorkItems, setTransition] = useState(pr.completion.transitionWorkItems);
  const [message, setMessage] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const blocked = unmet(pr);
  const bypass = blocked.length > 0;
  const options = {
    strategy,
    deleteSource,
    transitionWorkItems,
    ...(message === null ? {} : { message }),
  };

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    const result = await work();
    setBusy(false);
    if (result === undefined) return;
    toast.success(done);
    sheet.current?.close();
  };
  const merge = () =>
    run(
      () =>
        act('POST', '/complete', {
          ...options,
          head: pr.headSha,
          bypass,
          ...(bypass && reason.trim() ? { bypassReason: reason.trim() } : {}),
        }),
      `Merged into ${pr.target}`,
    );
  const later = () => run(() => act('PUT', '/auto-complete', options), 'Auto-complete is on');
  const cancel = () => run(() => act('DELETE', '/auto-complete'), 'Auto-complete is off');

  return (
    <Sheet
      ref={sheet}
      title={`Merge into ${pr.target}`}
      onClose={onClose}
      footer={
        <>
          {bypass &&
            (pr.autoComplete ? (
              <button type="button" className="button" disabled={busy} onClick={cancel}>
                Cancel auto-complete
              </button>
            ) : (
              <button type="button" className="button" disabled={busy} onClick={later}>
                Merge when ready
              </button>
            ))}
          {(!bypass || pr.canBypass) && (
            <button
              type="button"
              className={`button ${bypass ? 'danger' : 'primary'}`}
              disabled={busy || pr.conflicts}
              onClick={merge}
            >
              {busy ? <SyncIcon className="spin" /> : bypass ? 'Bypass and merge' : 'Merge'}
            </button>
          )}
        </>
      }
    >
      {pr.conflicts && (
        <div className="notice" role="alert">
          <AlertIcon className="tone-warn" />
          <div>
            <strong>Conflicts with {pr.target}</strong>
            <ul>
              {pr.conflictFiles.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {bypass && (
        <ul className="rows">
          {blocked.map((c) => (
            <li key={c.id} className="row">
              <CheckIconFor state={c.state} />
              <span>{c.name}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="rows">
        <label className="row">
          <span>Method</span>
          <select value={strategy} onChange={(e) => setStrategy(e.target.value as MergeStrategy)}>
            {strategies.map((s) => (
              <option key={s} value={s}>
                {strategyLabel[s]}
              </option>
            ))}
          </select>
        </label>
        <Switch label={`Delete ${pr.source}`} checked={deleteSource} onChange={setDeleteSource} />
        {pr.workItems.length > 0 && (
          <Switch label="Complete linked work items" checked={transitionWorkItems} onChange={setTransition} />
        )}
      </div>
      <label className="field">
        <span>Commit message</span>
        <textarea
          rows={4}
          value={message ?? pr.completion.message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </label>
      {bypass && pr.canBypass && (
        <label className="field">
          <span>Reason for bypassing</span>
          <input value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      )}
    </Sheet>
  );
}
