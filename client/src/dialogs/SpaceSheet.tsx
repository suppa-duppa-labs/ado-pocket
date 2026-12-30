import { useRef, useState } from 'react';
import type { Entrance, Space } from '../../../shared/types';
import { call, refreshEntrance } from '../entrance';
import { spaceClient } from '../spaces';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { toast } from '../ui/Toast';
import { AccountIcon, accountName, useRenewal } from './Accounts';

type Props = { space: Space; entrance: Entrance; onClose: () => void };
type Asking = 'sign-out' | 'remove' | null;

export function SpaceSheet({ space, entrance, onClose }: Props) {
  const [name, setName] = useState(space.name);
  const [asking, setAsking] = useState<Asking>(null);
  const account = entrance.accounts.find((a) => a.id === space.account);
  const renewal = useRenewal(spaceClient(space).call, account);
  const alone = !entrance.spaces.some((s) => s.id !== space.id && s.account === space.account);
  const stop = () => setAsking(null);
  const rename = async () => {
    if (name.trim() === space.name) return;
    try {
      await call('PATCH', `/spaces/${space.id}`, { name });
      await refreshEntrance();
    } catch (e) {
      setName(space.name);
      toast.error((e as Error).message);
    }
  };
  return (
    <Sheet title={space.name} onClose={onClose}>
      <label className="field">
        <span>Name</span>
        <input
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          onBlur={rename}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      </label>
      <div className="rows">
        <Fact name="Organization" value={space.organization} />
        <Fact name="Project" value={space.project} />
      </div>
      {account && (
        <div className="rows">
          <div className="row">
            <AccountIcon account={account} />
            <span className="ellipsis">{accountName(account)}</span>
            {account.azure === 'expired' && <span className="row-end tone-warn">Sign-in expired</span>}
          </div>
          {renewal.possible && (
            <button type="button" className="row link" onClick={renewal.start}>
              Sign in again
            </button>
          )}
          {account.azure === 'ok' && !account.fixed && (
            <button type="button" className="row link danger" onClick={() => setAsking('sign-out')}>
              Sign out
            </button>
          )}
        </div>
      )}
      {!space.fixed && (
        <div className="rows">
          <button type="button" className="row link danger" onClick={() => setAsking('remove')}>
            Remove space
          </button>
        </div>
      )}
      {renewal.sheet}
      {account && asking === 'sign-out' && (
        <Confirm
          title={`Sign out ${accountName(account)}?`}
          action="Sign out"
          onDo={() => call('POST', `/accounts/${account.id}/sign-out`)}
          onClose={stop}
        />
      )}
      {asking === 'remove' && (
        <Confirm
          title={`Remove ${space.name}?`}
          action={account && alone && !account.fixed ? 'Remove and sign out' : 'Remove'}
          onDo={() => call('DELETE', `/spaces/${space.id}`)}
          onClose={stop}
        />
      )}
    </Sheet>
  );
}

function Fact({ name, value }: { name: string; value: string }) {
  return (
    <div className="row">
      <span>{name}</span>
      <span className="row-end row-value">{value}</span>
    </div>
  );
}

type ConfirmProps = { title: string; action: string; onDo: () => Promise<unknown>; onClose: () => void };

function Confirm({ title, action, onDo, onClose }: ConfirmProps) {
  const sheet = useRef<SheetHandle>(null);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await onDo();
      await refreshEntrance();
      sheet.current?.close();
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Sheet
      ref={sheet}
      title={title}
      size="small"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="button" onClick={() => sheet.current?.close()}>
            Cancel
          </button>
          <button type="button" className="button danger" disabled={busy} onClick={go}>
            {action}
          </button>
        </>
      }
    />
  );
}
