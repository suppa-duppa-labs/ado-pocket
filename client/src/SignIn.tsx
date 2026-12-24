import { GitPullRequestIcon } from '@primer/octicons-react';
import { type ReactNode, useState } from 'react';
import type { Session } from '../../shared/types';
import { call } from './api';
import { addPasskey, signIn } from './auth';
import { navigate } from './router';

export function SignIn({ session, setup }: { session: Session; setup: boolean }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const code = setup ? window.location.hash.slice(1) : '';
  const first = Boolean(code) && session.needsSetup;
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      await (first ? addPasskey(code) : signIn());
      if (setup) navigate('/', { replace: true, animate: false });
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <Front title="ADO Pocket" error={error}>
      {session.needsSetup && !first ? (
        <p>Open the setup link to add the first passkey</p>
      ) : (
        <button type="button" className="button primary big" disabled={busy} onClick={go}>
          {first ? 'Create passkey' : 'Sign in'}
        </button>
      )}
    </Front>
  );
}

function Front({ title, error, children }: { title: string; error?: string; children?: ReactNode }) {
  return (
    <main className="sign-in">
      <span className="sign-in-mark">
        <GitPullRequestIcon size={40} />
      </span>
      <h1>{title}</h1>
      {children}
      <p role="alert" className="tone-bad">
        {error}
      </p>
    </main>
  );
}

export function Connect() {
  const query = new URLSearchParams(window.location.search);
  const port = Number(query.get('port'));
  const challenge = query.get('challenge') ?? '';
  const state = query.get('state') ?? '';
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fromApp = Number.isInteger(port) && port >= 1024 && port <= 65535 && challenge !== '';
  const connect = async () => {
    setBusy(true);
    setError('');
    try {
      const { code } = await call<{ code: string }>('POST', '/connect', { challenge });
      window.location.replace(`http://127.0.0.1:${port}/?${new URLSearchParams({ code, state })}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Front title="Connect the Mac app?" error={fromApp ? error : 'Start again from the Mac app'}>
      {fromApp && (
        <button type="button" className="button primary big" disabled={busy} onClick={connect}>
          Connect
        </button>
      )}
    </Front>
  );
}

export function Connected() {
  return <Front title="The Mac app is connected" />;
}
