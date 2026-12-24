import { useState } from 'react';
import type { Session } from '../../../shared/types';
import { call, queryClient } from '../api';
import { addPasskey } from '../auth';
import { needsInstall, useNotifications } from '../notifications';
import { setPrefs, type Theme, usePrefs } from '../prefs';
import { Segmented, Switch } from '../ui/bits';
import { usePhone } from '../ui/hooks';
import { Sheet } from '../ui/Sheet';
import { toast } from '../ui/Toast';

const themes: { value: Theme; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export async function signOut() {
  await call('POST', '/sign-out').catch(() => {});
  queryClient.clear();
  window.location.assign('/');
}

export function Settings({ session, onClose }: { session: Session; onClose: () => void }) {
  const phone = usePhone();
  const prefs = usePrefs();
  const push = useNotifications(session.pushKey);
  const [busy, setBusy] = useState(false);
  const toggle = async (next: boolean) => {
    setBusy(true);
    await push.change(next);
    setBusy(false);
  };
  const passkey = async () => {
    try {
      await addPasskey();
      toast.success('Passkey added');
    } catch (e) {
      toast.error((e as Error).message);
    }
  };
  return (
    <Sheet title="Settings" onClose={onClose}>
      <div className="rows">
        {needsInstall ? (
          <div className="row">
            <span>Notifications</span>
            <span className="tone-muted">Add to Home Screen first</span>
          </div>
        ) : (
          <Switch
            label="Notifications"
            checked={push.on}
            disabled={!push.supported || !push.ready || busy}
            onChange={toggle}
          />
        )}
      </div>
      <div className="rows">
        <div className="row">
          <span>Theme</span>
          <Segmented
            label="Theme"
            value={prefs.theme}
            options={themes}
            onChange={(theme) => setPrefs({ theme })}
          />
        </div>
        <Switch label="Wrap lines" checked={prefs.wrap} onChange={(wrap) => setPrefs({ wrap })} />
        <Switch
          label="Hide whitespace"
          checked={prefs.ignoreSpace}
          onChange={(ignoreSpace) => setPrefs({ ignoreSpace })}
        />
        {!phone && (
          <Switch label="Side by side" checked={prefs.split} onChange={(split) => setPrefs({ split })} />
        )}
      </div>
      <div className="rows">
        <button type="button" className="row link" onClick={passkey}>
          Add a passkey
        </button>
        <button type="button" className="row link danger" onClick={signOut}>
          Sign out
        </button>
      </div>
    </Sheet>
  );
}
