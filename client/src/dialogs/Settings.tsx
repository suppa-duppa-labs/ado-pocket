import { useState } from 'react';
import { themes as colorThemes, type Palette, themeOf } from '../../../shared/themes';
import type { Session } from '../../../shared/types';
import { call, queryClient } from '../api';
import { addPasskey } from '../auth';
import { needsInstall, useNotifications } from '../notifications';
import { isDark, setPrefs, type Theme, usePrefs } from '../prefs';
import { Segmented, Switch } from '../ui/bits';
import { usePhone } from '../ui/hooks';
import { Sheet } from '../ui/Sheet';
import { toast } from '../ui/Toast';

const appearances: { value: Theme; label: string }[] = [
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
      {(needsInstall || push.supported) && (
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
              disabled={!push.ready || busy}
              onChange={toggle}
            />
          )}
        </div>
      )}
      <div className="rows">
        <div className="row">
          <span>Appearance</span>
          <Segmented
            label="Appearance"
            value={prefs.theme}
            options={appearances}
            onChange={(theme) => setPrefs({ theme })}
          />
        </div>
        <div className="theme-picks" role="radiogroup" aria-label="Theme">
          {colorThemes.map(({ id, name }) => (
            <ThemePick
              key={id}
              name={name}
              colors={themeOf(id)[isDark() ? 'dark' : 'light']}
              checked={prefs.colors === id}
              onPick={() => setPrefs({ colors: id })}
            />
          ))}
        </div>
      </div>
      <div className="rows">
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
        {session.signIn === 'passkey' && (
          <button type="button" className="row link" onClick={passkey}>
            Add a passkey
          </button>
        )}
        <button type="button" className="row link danger" onClick={signOut}>
          Sign out
        </button>
      </div>
    </Sheet>
  );
}

type PickProps = { name: string; colors: Palette; checked: boolean; onPick: () => void };

function ThemePick({ name, colors, checked, onPick }: PickProps) {
  return (
    <button type="button" role="radio" aria-checked={checked} className="theme-pick" onClick={onPick}>
      <span className="theme-sample" aria-hidden="true">
        <span style={{ background: colors.alt }}>
          <i style={{ background: colors.accent }} />
          <i style={{ background: colors.faint, width: '70%' }} />
        </span>
        <span style={{ background: colors.bg }}>
          <i style={{ background: colors['t-k'], width: '45%' }} />
          <i style={{ background: colors['add-word'] }} />
          <i style={{ background: colors['del-word'], width: '75%' }} />
        </span>
      </span>
      {name}
    </button>
  );
}
