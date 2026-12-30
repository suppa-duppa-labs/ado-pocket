import { AlertFillIcon, ChevronDownIcon, PlusIcon } from '@primer/octicons-react';
import { type MouseEvent, useEffect, useSyncExternalStore } from 'react';
import type { Space } from '../../shared/types';
import { AddSpace } from './dialogs/AddSpace';
import { useEntrance } from './entrance';
import { usePrefs } from './prefs';
import { IS_MAC, pressed } from './pressed';
import { type CommandId, keysOf, labelOf, type Shortcuts, spaceCommand } from './shortcuts';
import { rem } from './size';
import { useSpace } from './space';
import { spaceClient } from './spaces';
import { usePhone, useTouch } from './ui/hooks';
import { type MenuItem, MenuRows, openMenu } from './ui/Menu';

export const showSpace = (space: Pick<Space, 'id' | 'home'>) => spaceClient(space).navigation.show();

function lettersOf(name: string): string {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters =
    words.length > 1 ? words.slice(0, 2).map((w) => [...w][0]) : [...(words[0] ?? '')].slice(0, 2);
  return letters.join('').toUpperCase();
}

export function SpaceTile({ space, size = 20 }: { space: Pick<Space, 'name' | 'hue'>; size?: number }) {
  const box = { width: rem(size), height: rem(size), fontSize: rem(size * 0.44) };
  return (
    <span
      className="space-tile"
      style={{ ...box, '--hue': space.hue } as React.CSSProperties}
      aria-hidden="true"
    >
      {lettersOf(space.name)}
    </span>
  );
}

function useDigits(spaces: Space[]) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const command = pressed(e);
      const space = command && spaces.find((_, i) => spaceCommand(i) === command);
      if (!space) return;
      if (document.querySelector('dialog.sheet[open]')) return;
      if ((e.target as HTMLElement).closest('input, textarea, select')) return;
      e.preventDefault();
      showSpace(space);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [spaces]);
}

function SpaceKeys({ command, own }: { command: CommandId | undefined; own: Shortcuts }) {
  const combo = command && keysOf(own, command)[0];
  return combo && <kbd>{labelOf(combo, IS_MAC)}</kbd>;
}

let adding = false;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
function setAdding(next: boolean) {
  adding = next;
  for (const fn of listeners) fn();
}

/** What belongs to switching and must stay when the space on screen is replaced. */
export function Switching({ spaces }: { spaces: Space[] }) {
  useDigits(spaces);
  return useSyncExternalStore(subscribe, () => adding) && <AddSpace onClose={() => setAdding(false)} />;
}

type RowsProps = { current: Space['id']; onDone: () => void };

function SpaceRows({ current, onDone }: RowsProps) {
  const phone = usePhone();
  const touch = useTouch();
  const { spaces = [], manages = false } = useEntrance().data ?? {};
  const { shortcuts } = usePrefs();
  const items: MenuItem[] = [
    ...spaces.map((space, i) => ({
      key: space.id,
      label: space.label,
      icon: <SpaceTile space={space} size={phone ? 28 : 20} />,
      checked: space.id === current,
      end: (
        <>
          {space.azure === 'expired' && <AlertFillIcon className="tone-warn" aria-label="Sign-in expired" />}
          {space.id !== current && space.waiting > 0 && <span className="count">{space.waiting}</span>}
          {!touch && <SpaceKeys command={spaceCommand(i)} own={shortcuts} />}
        </>
      ),
      onSelect: () => showSpace(space),
    })),
    ...(manages
      ? (['divider', { label: 'Add space', icon: <PlusIcon />, onSelect: () => setAdding(true) }] as const)
      : []),
  ];
  return <MenuRows items={items} onDone={onDone} />;
}

type SwitchProps = { place: 'toolbar' | 'tab-bar' | 'nav-bar' };

/** The space on screen and the way to the others, once there are others. */
export function SpaceSwitch({ place }: SwitchProps) {
  const { id } = useSpace();
  const phone = usePhone();
  const { spaces = [] } = useEntrance().data ?? {};
  const current = spaces.find((s) => s.id === id);
  if (!current || spaces.length < 2) return null;
  const waiting = spaces.reduce((n, s) => (s === current ? n : n + s.waiting), 0);
  return (
    <button
      type="button"
      className={{ toolbar: 'toolbar-button pick', 'tab-bar': undefined, 'nav-bar': 'icon-button' }[place]}
      aria-label={`Space: ${current.label}`}
      aria-haspopup="menu"
      onClick={(e: MouseEvent<HTMLElement>) =>
        openMenu('Spaces', (onDone) => <SpaceRows current={id} onDone={onDone} />, e.currentTarget)
      }
    >
      <SpaceTile space={current} size={phone ? 24 : 18} />
      {place !== 'nav-bar' && (
        <span className="ellipsis">{place === 'toolbar' ? current.label : current.name}</span>
      )}
      {waiting > 0 && <span className="count">{waiting}</span>}
      {!phone && <ChevronDownIcon size={12} />}
    </button>
  );
}
