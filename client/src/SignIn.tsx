import { GitPullRequestIcon } from '@primer/octicons-react';
import { useState } from 'react';
import type { Session } from '../../shared/types';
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
    <main className="sign-in">
      <span className="sign-in-mark">
        <GitPullRequestIcon size={40} />
      </span>
      <h1>ADO Pocket</h1>
      {session.needsSetup && !first ? (
        <p>Open the setup link to add the first passkey</p>
      ) : (
        <button type="button" className="button primary big" disabled={busy} onClick={go}>
          {first ? 'Create passkey' : 'Sign in'}
        </button>
      )}
      <p role="alert" className="tone-bad">
        {error}
      </p>
    </main>
  );
}
