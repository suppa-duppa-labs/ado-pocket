import { KeyIcon, PersonIcon } from '@primer/octicons-react';
import { type FormEvent, type Ref, useId, useRef, useState } from 'react';
import type { Account } from '../../../shared/types';
import { call, refreshEntrance } from '../entrance';
import type { Call } from '../request';
import { useMicrosoft } from '../signing-in';
import { Sheet, type SheetHandle } from '../ui/Sheet';

export const accountName = ({ kind, name, organization }: Account) =>
  kind === 'token' && organization && organization !== name ? `${name} · ${organization}` : name;

export const AccountIcon = ({ account }: { account: Account }) =>
  account.kind === 'token' ? <KeyIcon className="tone-muted" /> : <PersonIcon className="tone-muted" />;

type MicrosoftProps = {
  ref?: Ref<SheetHandle>;
  microsoft: ReturnType<typeof useMicrosoft>;
  onBack?: () => void;
  onAgain: () => void;
  onClose: () => void;
};

export function MicrosoftSheet({ ref, microsoft, onBack, onAgain, onClose }: MicrosoftProps) {
  const { prompt, busy, error, open } = microsoft;
  return (
    <Sheet
      ref={ref}
      title="Sign in with Microsoft"
      onClose={onClose}
      footer={
        <>
          {onBack && (
            <button type="button" className="button" onClick={onBack}>
              Back
            </button>
          )}
          {error ? (
            <button type="button" className="button primary" onClick={onAgain}>
              Try again
            </button>
          ) : (
            <button type="button" className="button primary" disabled={!prompt} onClick={open}>
              Copy and open
            </button>
          )}
        </>
      }
    >
      {error ? (
        <p className="code-shown tone-bad" role="alert">
          {error}
        </p>
      ) : (
        <output className="code-shown" aria-label="Code" aria-busy={busy}>
          {prompt?.code ?? '\u00a0'}
        </output>
      )}
    </Sheet>
  );
}

type TokenProps = {
  ref?: Ref<SheetHandle>;
  /** The account whose access token no longer works; without one the token is for a new account. */
  account?: Account;
  onBack?: () => void;
  onClose: () => void;
  onDone: (account: string) => void;
};

export function TokenSheet({ ref, account, onBack, onClose, onDone }: TokenProps) {
  const form = useId();
  const [organization, setOrganization] = useState(account?.organization ?? '');
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (account) {
        await call('PUT', `/accounts/${account.id}/token`, { token });
        onDone(account.id);
      } else {
        const added = await call<{ account: string }>('POST', '/accounts/token', { organization, token });
        onDone(added.account);
      }
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Sheet
      ref={ref}
      title="Access token"
      onClose={onClose}
      footer={
        <>
          {onBack && (
            <button type="button" className="button" onClick={onBack}>
              Back
            </button>
          )}
          <button
            type="submit"
            form={form}
            className="button primary"
            disabled={busy || !organization.trim() || !token.trim()}
          >
            Continue
          </button>
        </>
      }
    >
      <form id={form} className="ask" onSubmit={save}>
        <label className="field">
          <span>Organization</span>
          <input
            value={organization}
            disabled={account !== undefined}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => setOrganization(e.target.value)}
          />
        </label>
        <label className="field">
          <span>Access token</span>
          <input
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </label>
        {error && (
          <p className="tone-bad" role="alert">
            {error}
          </p>
        )}
      </form>
    </Sheet>
  );
}

/** Signs an account in again, through one of its spaces. */
export function useRenewal(call: Call, account: Account | undefined) {
  const own = useRef<SheetHandle>(null);
  const [asking, setAsking] = useState(false);
  const done = () => {
    refreshEntrance();
    own.current?.close();
  };
  const microsoft = useMicrosoft({ call, path: '/azure/sign-in', onDone: done });
  const start = () => {
    setAsking(true);
    if (account?.kind !== 'token') microsoft.start();
  };
  const close = () => {
    microsoft.giveUp();
    setAsking(false);
  };
  const sheet = !asking ? null : account?.kind === 'token' ? (
    <TokenSheet ref={own} account={account} onClose={close} onDone={done} />
  ) : (
    <MicrosoftSheet ref={own} microsoft={microsoft} onAgain={start} onClose={close} />
  );
  return {
    possible: account?.azure === 'expired' && !(account.kind === 'token' && account.fixed),
    start,
    sheet,
  };
}
