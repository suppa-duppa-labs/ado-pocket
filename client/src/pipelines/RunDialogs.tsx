import { useRef, useState } from 'react';
import type { RunDetail } from '../../../shared/types';
import { useRunAction } from '../api';
import { useKept } from '../turning';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { toast } from '../ui/Toast';
import { type RunDialog, stageName } from './RunView';

type Props = { run: RunDetail; dialog: RunDialog; onClose: () => void };

export function RunDialogs({ run, dialog, onClose }: Props) {
  const act = useRunAction(run.id);
  const sheet = useRef<SheetHandle>(null);
  const [comment, setComment] = useKept(`run-comment/${run.id}`, '');
  const [busy, setBusy] = useState(false);
  const send = async (path: string, body: unknown, done: string) => {
    setBusy(true);
    const ok = await act(path, body);
    setBusy(false);
    if (!ok) return;
    toast.success(done);
    sheet.current?.close();
  };
  const what = (
    <div className="rows">
      <div className="row">
        <span className="ellipsis">{run.pipeline.name}</span>
        <span className="spacer" />
        <code className="ellipsis">{run.ref?.name ?? run.sha.slice(0, 8)}</code>
      </div>
      {run.title !== run.ref?.name && (
        <div className="row">
          <span>{run.title}</span>
        </div>
      )}
    </div>
  );

  if (dialog.kind === 'cancel') {
    return (
      <Sheet
        ref={sheet}
        title="Cancel this run?"
        size="small"
        onClose={onClose}
        footer={
          <button
            type="button"
            className="button danger"
            disabled={busy}
            onClick={() => send('/cancel', {}, 'Canceling')}
          >
            Cancel run
          </button>
        }
      >
        {what}
      </Sheet>
    );
  }

  const { kind, stage } = dialog;
  const name = stageName(run, stage);
  if (kind === 'rerun') {
    const rerun = (allJobs: boolean) =>
      send(`/stages/${encodeURIComponent(stage.ref)}/retry`, { allJobs }, `Rerunning ${name}`);
    const partly = stage.state === 'failed' || stage.state === 'canceled';
    return (
      <Sheet
        ref={sheet}
        title={`Rerun ${name}?`}
        size="small"
        onClose={onClose}
        footer={
          <>
            <button
              type="button"
              className={`button ${partly ? '' : 'primary'}`}
              disabled={busy}
              onClick={() => rerun(true)}
            >
              All jobs
            </button>
            {partly && (
              <button type="button" className="button primary" disabled={busy} onClick={() => rerun(false)}>
                Failed jobs
              </button>
            )}
          </>
        }
      >
        {what}
      </Sheet>
    );
  }

  const approving = kind === 'approved';
  return (
    <Sheet
      ref={sheet}
      title={`${approving ? 'Approve' : 'Reject'} ${name}?`}
      onClose={onClose}
      footer={
        <button
          type="button"
          className={`button ${approving ? 'primary' : 'danger'}`}
          disabled={busy || !stage.approval}
          onClick={() =>
            send(
              `/approvals/${stage.approval?.id}`,
              { status: kind, comment },
              approving ? `Approved ${name}` : `Rejected ${name}`,
            )
          }
        >
          {approving ? 'Approve' : 'Reject'}
        </button>
      }
    >
      {what}
      <label className="field">
        <span>Comment</span>
        <textarea rows={3} value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
    </Sheet>
  );
}
