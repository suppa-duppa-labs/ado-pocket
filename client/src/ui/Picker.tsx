import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { dismissSheet, Sheet } from './Sheet';

export type Choice = {
  key: string;
  content: ReactNode;
  /** Resolves to undefined when it did not work, which leaves the list open. */
  onPick: () => unknown;
};

type Props = {
  title: string;
  label: string;
  text: string;
  onText: (text: string) => void;
  choices: Choice[];
  /** Whether the choices belong to the text as it is now. Nothing can be chosen until they do. */
  settled: boolean;
  /** The choice that Enter takes when no other was moved to. */
  first?: string;
  size?: 'small' | 'medium';
  onClose: () => void;
  children?: ReactNode;
};

export function Picker(props: Props) {
  const { title, label, text, onText, choices, settled, first, size = 'small', onClose, children } = props;
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const [moved, setMoved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const at = settled ? choices.findIndex((c) => c.key === moved) : -1;
  const active = at >= 0 || !settled ? at : choices.findIndex((c) => c.key === first);

  const pick = async (choice: Choice) => {
    if (busy || !settled) return;
    setBusy(true);
    const done = await choice.onPick();
    setBusy(false);
    const isOpen = list.current?.closest('dialog')?.open;
    if (done !== undefined && isOpen) dismissSheet();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const choice = choices[active];
      if (choice && !e.repeat) pick(choice);
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    if (!settled || choices.length === 0) return;
    const down = e.key === 'ArrowDown';
    const next = active < 0 ? (down ? 0 : choices.length - 1) : active + (down ? 1 : -1);
    setMoved(choices[(next + choices.length) % choices.length]?.key ?? null);
  };
  useEffect(() => {
    if (moved !== null)
      list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [moved]);

  return (
    <Sheet title={title} size={size} onClose={onClose}>
      <label className="field">
        <span>{label}</span>
        <input
          autoFocus
          data-autofocus
          type="search"
          role="combobox"
          aria-expanded={choices.length > 0}
          aria-controls={id}
          aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
          autoComplete="off"
          value={text}
          onChange={(e) => {
            setMoved(null);
            onText(e.target.value);
          }}
          onKeyDown={onKeyDown}
        />
      </label>
      <div className="picker" aria-busy={!settled || busy}>
        <div className="menu-rows" role="listbox" id={id} aria-label={title} ref={list}>
          {choices.map((choice, i) => (
            <button
              key={choice.key}
              id={`${id}-${i}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={i === active}
              disabled={!settled || busy}
              onClick={() => pick(choice)}
            >
              {choice.content}
            </button>
          ))}
        </div>
        {children}
      </div>
    </Sheet>
  );
}
