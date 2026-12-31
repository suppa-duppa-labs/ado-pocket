import { AlertFillIcon, ChevronRightIcon, DashIcon, PlusIcon } from '@primer/octicons-react';
import { type MouseEvent, useEffect, useMemo, useRef, useState } from 'react';
import { themes as colorThemes, type Palette, themeOf } from '../../../shared/themes';
import type { Entrance } from '../../../shared/types';
import { addPasskey } from '../auth';
import { call, useEntrance } from '../entrance';
import { newsFor } from '../news';
import { needsInstall, useNotifications } from '../notifications';
import { isDark, setPrefs, type TalkSide, type Theme, usePrefs } from '../prefs';
import { SpaceTile } from '../SpaceSwitch';
import { SIZES } from '../size';
import { forgetEverything } from '../spaces';
import { Segmented, Switch } from '../ui/bits';
import { usePhone, useTouch } from '../ui/hooks';
import { Sheet } from '../ui/Sheet';
import { toast } from '../ui/Toast';
import { AddSpace } from './AddSpace';
import { ShortcutsSheet } from './Shortcuts';
import { SpaceSheet } from './SpaceSheet';
import { WhatsNew } from './WhatsNew';

const appearances: { value: Theme; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];
const sides: { value: TalkSide; label: string }[] = [
  { value: 'left', label: 'Left' },
  { value: 'right', label: 'Right' },
];

export async function signOut() {
  await call('POST', '/sign-out').catch(() => {});
  await forgetEverything();
  window.location.assign('/');
}

export function Settings({ onClose }: { onClose: () => void }) {
  const entrance = useEntrance().data;
  const phone = usePhone();
  const touch = useTouch();
  const prefs = usePrefs();
  const push = useNotifications(entrance?.pushKey);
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
      {entrance?.manages && <SpaceRows entrance={entrance} />}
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
        <SizeRow size={prefs.size} />
        <div className="row">
          <span>Appearance</span>
          <Segmented
            label="Appearance"
            value={prefs.theme}
            options={appearances}
            onChange={(theme) => setPrefs({ theme })}
          />
        </div>
        {!phone && (
          <div className="row">
            <span>Conversation</span>
            <Segmented
              label="Conversation"
              value={prefs.talkSide}
              options={sides}
              onChange={(talkSide) => setPrefs({ talkSide })}
            />
          </div>
        )}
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
        <Switch
          label="Newest comments first"
          checked={prefs.newestFirst}
          onChange={(newestFirst) => setPrefs({ newestFirst })}
        />
        {!phone && (
          <Switch
            label="Narrow empty columns"
            checked={prefs.thinColumns}
            onChange={(thinColumns) => setPrefs({ thinColumns })}
          />
        )}
      </div>
      {!touch && <ShortcutsRow />}
      <div className="rows">
        <NewsRow touch={touch} />
        {entrance?.signIn === 'passkey' && (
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

function NewsRow({ touch }: { touch: boolean }) {
  const [opened, setOpened] = useState(false);
  const news = useMemo(() => newsFor(touch), [touch]);
  if (news.length === 0) return null;
  return (
    <>
      <button type="button" className="row" onClick={() => setOpened(true)}>
        <span>What's new</span>
        <span className="row-end tone-muted">
          <ChevronRightIcon />
        </span>
      </button>
      {opened && <WhatsNew news={news} onClose={() => setOpened(false)} />}
    </>
  );
}

function SpaceRows({ entrance }: { entrance: Entrance }) {
  const { spaces } = entrance;
  const [opened, setOpened] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const space = spaces.find((s) => s.id === opened);
  return (
    <div className="rows">
      {spaces.length > 1 &&
        spaces.map((s) => (
          <button key={s.id} type="button" className="row" onClick={() => setOpened(s.id)}>
            <SpaceTile space={s} size={24} />
            <span className="ellipsis">{s.label}</span>
            <span className="row-end tone-muted">
              {s.azure === 'expired' && <AlertFillIcon className="tone-warn" aria-label="Sign-in expired" />}
              <ChevronRightIcon />
            </span>
          </button>
        ))}
      <button type="button" className="row link" onClick={() => setAdding(true)}>
        Add space
      </button>
      {space && <SpaceSheet space={space} entrance={entrance} onClose={() => setOpened(null)} />}
      {adding && <AddSpace onClose={() => setAdding(false)} />}
    </div>
  );
}

function ShortcutsRow() {
  const [opened, setOpened] = useState(false);
  return (
    <div className="rows">
      <button type="button" className="row" onClick={() => setOpened(true)}>
        <span>Keyboard shortcuts</span>
        <span className="row-end tone-muted">
          <ChevronRightIcon />
        </span>
      </button>
      {opened && <ShortcutsSheet onClose={() => setOpened(false)} />}
    </div>
  );
}

function SizeRow({ size }: { size: number }) {
  const phone = usePhone();
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sheet = row.current?.closest('dialog');
    if (!sheet) return;
    sheet.style.width = '';
    sheet.style.height = '';
  }, [phone]);
  const at = SIZES.indexOf(size);
  const step = (by: number) => (e: MouseEvent<HTMLElement>) => {
    const button = e.currentTarget;
    const next = SIZES[at + by];
    const sheet = button.closest('dialog');
    if (!next || !sheet) return;
    const { width, height } = sheet.getBoundingClientRect();
    const { top } = button.getBoundingClientRect();
    if (!phone) sheet.style.width = `${width}px`;
    sheet.style.height = `${height}px`;
    sheet.dataset.sizing = '';
    setPrefs({ size: next });
    // Keeps the button under the finger. The sheet grows from the bottom on a phone, and from its middle elsewhere.
    const moved = button.getBoundingClientRect().top - top;
    sheet.style.height = `${height + moved * (phone ? 1 : 2)}px`;
  };
  return (
    <div className="row" ref={row}>
      <span>Text size</span>
      <div className="stepper" role="group" aria-label="Text size">
        <button type="button" aria-label="Smaller" disabled={at === 0} onClick={step(-1)}>
          <DashIcon />
        </button>
        <output>{size}%</output>
        <button type="button" aria-label="Larger" disabled={at === SIZES.length - 1} onClick={step(1)}>
          <PlusIcon />
        </button>
      </div>
    </div>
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
