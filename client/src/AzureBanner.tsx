import { useState } from 'react';
import { call } from './api';
import { copyText } from './plain';
import { toast } from './ui/Toast';

export function AzureBanner() {
  const [prompt, setPrompt] = useState<{ url: string; code: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try {
      setPrompt(await call('POST', '/azure/sign-in'));
    } catch (e) {
      toast.error((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <div className="banner" role="alert">
      <span>Azure sign-in expired</span>
      {prompt ? (
        <button
          type="button"
          className="button"
          onClick={() => {
            copyText(prompt.code).catch(() => {});
            window.open(prompt.url, '_blank', 'noreferrer');
          }}
        >
          Copy {prompt.code} and open
        </button>
      ) : (
        <button type="button" className="button" disabled={busy} onClick={start}>
          Sign in again
        </button>
      )}
    </div>
  );
}
