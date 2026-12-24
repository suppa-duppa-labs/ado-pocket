import { GitPullRequestIcon } from '@primer/octicons-react';
import { type ReactNode, useEffect, useState } from 'react';
import type { Session } from '../../shared/types';
import { call, queryClient } from './api';
import { addPasskey, signIn } from './auth';
import { onPhone } from './Install';
import { installed } from './notifications';
import { navigate, useRoute } from './router';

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

export function Front({ title, error, children }: { title: string; error?: string; children?: ReactNode }) {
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

// Read before anything else, because the app drops it from the address while an old session is still remembered.
const { pathname, search } = window.location;
let carried = (pathname === '/' && new URLSearchParams(search).get('join')) || '';

/** Lets this device in with a code from the Mac app: scanned, carried by the Home Screen icon, or typed. */
export function Join() {
  const { phone } = useRoute();
  const [given] = useState(() => (phone === 'join' ? window.location.hash.slice(1) : carried));
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(given !== '');
  const enter = async (value: string) => {
    carried = '';
    setBusy(true);
    setError('');
    try {
      const { next } = await call<{ next: string }>('POST', '/join', { code: value });
      if (onPhone && !installed) return window.location.replace(`/install?join=${next}`);
      navigate('/', { replace: true, animate: false });
      await queryClient.invalidateQueries();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  useEffect(() => {
    if (given) enter(given);
  }, []);
  if (busy && given && !code) return <div className="splash" />;
  return (
    <Front title="ADO Pocket" error={error}>
      <form
        className="join"
        onSubmit={(e) => {
          e.preventDefault();
          enter(code);
        }}
      >
        <label htmlFor="join-code">Code from the Mac app</label>
        <input
          id="join-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoCapitalize="characters"
          autoComplete="one-time-code"
          autoCorrect="off"
          spellCheck={false}
          maxLength={12}
        />
        <button type="submit" className="button primary big" disabled={busy || code.trim().length < 8}>
          Continue
        </button>
      </form>
    </Front>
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
