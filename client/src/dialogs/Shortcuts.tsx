import { useEffect, useRef, useState } from 'react';
import { useEntrance } from '../entrance';
import { setPrefs, usePrefs } from '../prefs';
import { IS_MAC } from '../pressed';
import {
  assign,
  COMMANDS,
  type Command,
  type CommandId,
  comboOf,
  commandOf,
  holderOf,
  isChanged,
  keysOf,
  labelOf,
  refusal,
  type Shortcuts,
  spaceCommand,
} from '../shortcuts';
import { Sheet } from '../ui/Sheet';

/** The keys being recorded: those of a command at `at`, or its first ones. */
type Recording = { id: CommandId; at: number };
type Taking = { id: CommandId; keys: readonly string[]; from: CommandId[] };

const change = (shortcuts: Shortcuts) => setPrefs({ shortcuts });

function takingOf(own: Shortcuts, id: CommandId, keys: readonly string[]): Taking {
  const holders = keys.map((k) => holderOf(own, k)).filter((h) => h !== undefined && h !== id);
  return { id, keys, from: [...new Set(holders)] as CommandId[] };
}

export function ShortcutsSheet({ onClose }: { onClose: () => void }) {
  const own = usePrefs().shortcuts;
  const { spaces = [] } = useEntrance().data ?? {};
  const [recording, setRecording] = useState<Recording | null>(null);
  const [taking, setTaking] = useState<Taking | null>(null);
  const [refused, setRefused] = useState<string | null>(null);

  const stop = () => {
    setRecording(null);
    setTaking(null);
    setRefused(null);
  };
  const give = (id: CommandId, keys: readonly string[]) => {
    stop();
    const next = takingOf(own, id, keys);
    if (next.from.length > 0) setTaking(next);
    else change(assign(own, id, keys));
  };
  const replaced = ({ id, at }: Recording, combo: string | null) => {
    const keys = [...keysOf(own, id)];
    keys.splice(at, 1, ...(combo ? [combo] : []));
    return keys;
  };

  useRecorder(recording, {
    onStop: stop,
    onPress: (combo) => {
      if (!recording) return;
      const why = refusal(recording.id, combo, IS_MAC);
      setRefused(why && `${labelOf(combo, IS_MAC)} is used ${why}`);
      if (!why) give(recording.id, replaced(recording, combo));
    },
  });

  const switches = spaces.length > 1 ? spaces.map((_, i) => spaceCommand(i)) : [];
  const shown = COMMANDS.filter((c) => c.group !== 'Spaces' || switches.includes(c.id));
  const groups = [...new Set(shown.map((c) => c.group))];
  return (
    <Sheet title="Keyboard shortcuts" onClose={onClose}>
      {groups.map((group) => (
        <section key={group} className="projects">
          <h3>{group}</h3>
          <div className="rows">
            {shown
              .filter((c) => c.group === group)
              .map((command) => (
                <Row
                  key={command.id}
                  command={command}
                  own={own}
                  at={recording?.id === command.id ? recording.at : null}
                  refused={recording?.id === command.id ? refused : null}
                  taking={taking?.id === command.id ? taking : null}
                  onRecord={(at) => {
                    stop();
                    setRecording({ id: command.id, at });
                  }}
                  onClear={() => recording && give(command.id, replaced(recording, null))}
                  onReset={() => give(command.id, commandOf(command.id).keys)}
                  onTake={() => {
                    stop();
                    if (taking) change(assign(own, taking.id, taking.keys));
                  }}
                  onCancel={stop}
                />
              ))}
          </div>
        </section>
      ))}
      <div className="rows">
        <button
          type="button"
          className="row link"
          disabled={Object.keys(own).length === 0}
          onClick={() => {
            stop();
            change({});
          }}
        >
          Reset all
        </button>
      </div>
    </Sheet>
  );
}

function useRecorder(
  recording: Recording | null,
  handlers: { onPress: (combo: string) => void; onStop: () => void },
) {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    if (!recording) return;
    const listening = new AbortController();
    const options = { capture: true, signal: listening.signal };
    const stop = () => latest.current.onStop();
    window.addEventListener(
      'keydown',
      (e) => {
        e.preventDefault();
        e.stopImmediatePropagation();
        const combo = comboOf(e, IS_MAC);
        if (combo === 'Escape') stop();
        else if (combo && !e.repeat) latest.current.onPress(combo);
      },
      options,
    );
    window.addEventListener(
      'pointerdown',
      (e) => {
        if (!(e.target as Element).closest('.shortcut[data-recording]')) stop();
      },
      options,
    );
    window.addEventListener('blur', stop, { signal: listening.signal });
    return () => listening.abort();
  }, [recording]);
}

function takenLabel(own: Shortcuts, { id, keys, from }: Taking) {
  const taken = keys.filter((k) => ![undefined, id].includes(holderOf(own, k)));
  const names = from.map((f) => commandOf(f).name).join(' and ');
  return `${taken.map((k) => labelOf(k, IS_MAC)).join(' and ')} ${taken.length > 1 ? 'are' : 'is'} used by ${names}`;
}

type RowProps = {
  command: Command;
  own: Shortcuts;
  at: number | null;
  refused: string | null;
  taking: Taking | null;
  onRecord: (at: number) => void;
  onClear: () => void;
  onReset: () => void;
  onTake: () => void;
  onCancel: () => void;
};

function Row({ command, own, at, refused, taking, ...on }: RowProps) {
  const keys = keysOf(own, command.id);
  const places = keys.length > 0 ? keys : [null];
  return (
    <div className="row shortcut" data-recording={at === null ? undefined : ''}>
      <span>{command.name}</span>
      <span className="row-end">
        {at !== null && keys.length > 0 && (
          <button type="button" className="text-button" onClick={on.onClear}>
            Clear
          </button>
        )}
        {at === null && isChanged(own, command.id) && (
          <button
            type="button"
            className="text-button"
            aria-label={`Reset ${command.name}`}
            onClick={on.onReset}
          >
            Reset
          </button>
        )}
        {places.map((combo, i) => (
          <button
            key={combo}
            type="button"
            className="shortcut-keys"
            aria-label={`${command.name}: ${combo ? labelOf(combo, IS_MAC) : 'None'}`}
            aria-pressed={at === i}
            onClick={() => on.onRecord(i)}
          >
            {at === i ? 'Press keys' : combo ? labelOf(combo, IS_MAC) : 'None'}
          </button>
        ))}
      </span>
      {refused && (
        <span className="shortcut-note" role="alert">
          {refused}
        </span>
      )}
      {taking && (
        <span className="shortcut-note" role="alert">
          <span>{takenLabel(own, taking)}</span>
          <button type="button" className="text-button" onClick={on.onCancel}>
            Cancel
          </button>
          <button type="button" className="text-button" onClick={on.onTake}>
            Use here
          </button>
        </span>
      )}
    </div>
  );
}
