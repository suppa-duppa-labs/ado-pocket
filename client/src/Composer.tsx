import { FileDiffIcon, ImageIcon } from '@primer/octicons-react';
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { suggestionBlock, suggestionsIn } from '../../shared/suggestions';
import type { Person } from '../../shared/types';
import { usePeople } from './api';
import { usePrefs } from './prefs';
import { useSpace } from './space';
import type { SpaceStorage } from './storage';
import { Avatar } from './ui/bits';
import { toast } from './ui/Toast';

const MENTION_AT_END = /(?:^|\s)@([\p{L}][\p{L} .'-]{0,30})?$/u;

const BAR = 46;

type Props = {
  /** What is written about, as the path its pictures are sent under. */
  subject: `/prs/${number}` | `/tickets/${number}`;
  storageKey: string;
  placeholder: string;
  people: Person[];
  initial?: string;
  suggestion?: string;
  autoFocus?: boolean;
  onCancel?: () => void;
  actions: (state: { text: string; busy: boolean; submit: (fn: Submit) => void }) => ReactNode;
};
type Submit = (content: string) => Promise<unknown>;

/** The boxes that write the same text, as when a thread is in the changes and in the conversation next to them. */
type Twin = { storage: SpaceStorage; storageKey: string; show: (text: string) => void };
const boxes = new Set<Twin>();

/** Where the text that is not sent yet is kept in the storage of the space. */
export const unsentAt = (storageKey: string) => `text:${storageKey}`;

export function toNames(content: string, mentions: Record<string, string>): string {
  return content.replace(/@<([0-9A-F-]{36})>/gi, (raw, id: string) => {
    const name = mentions[id.toLowerCase()];
    return name ? `@${name}` : raw;
  });
}

function toIds(text: string, people: Person[]): string {
  const longestFirst = [...people].sort((a, b) => b.name.length - a.name.length);
  const code = new Set(suggestionsIn(text).flatMap((s) => s.lines.map((_, i) => s.line + i)));
  return text
    .split('\n')
    .map((line, i) =>
      code.has(i)
        ? line
        : longestFirst.reduce((out, p) => out.replaceAll(`@${p.name}`, `@<${p.id.toUpperCase()}>`), line),
    )
    .join('\n');
}

function fit(el: HTMLTextAreaElement) {
  el.style.height = 'auto';
  if (el.value) el.style.height = `${el.scrollHeight + 2}px`;
}

/** A phone only keeps the line that is written in sight, and not the button below it. */
function useAboveKeyboard(box: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const show = () => {
      const el = box.current;
      if (!el?.contains(document.activeElement)) return;
      const hidden = el.getBoundingClientRect().bottom - (viewport.offsetTop + viewport.height);
      if (hidden > 0) el.closest('.scroll')?.scrollBy(0, hidden + 8);
    };
    viewport.addEventListener('resize', show);
    return () => viewport.removeEventListener('resize', show);
  }, [box]);
}

export function Composer(props: Props) {
  const {
    subject,
    storageKey,
    placeholder,
    people,
    initial = '',
    suggestion,
    autoFocus,
    onCancel,
    actions,
  } = props;
  const { call, storage } = useSpace();
  const keep = (value: string) => storage.set(unsentAt(storageKey), value || null);
  const [text, setText] = useState(() => storage.get(unsentAt(storageKey)) ?? initial);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [query, setQuery] = useState<string | null>(null);
  const picked = useRef<Person[]>([]);
  const area = useRef<HTMLTextAreaElement>(null);
  const { size } = usePrefs();
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const fitted = useRef(0);
  const sending = useRef(false);

  const [twin] = useState<Twin>(() => ({ storage, storageKey, show: setText }));
  useEffect(() => {
    boxes.add(twin);
    return () => {
      boxes.delete(twin);
    };
  }, [twin]);
  const share = (value: string) => {
    setText(value);
    for (const box of boxes) if (box.storage === storage && box.storageKey === storageKey) box.show(value);
  };

  const update = (value: string) => {
    share(value);
    keep(value === initial ? '' : value);
  };
  useLayoutEffect(() => {
    if (area.current) fit(area.current);
  }, [text, size]);
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === 0 || el.clientWidth === fitted.current) return;
      fitted.current = el.clientWidth;
      fit(el);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useAboveKeyboard(box);

  const written = () => area.current?.value ?? storage.get(unsentAt(storageKey)) ?? initial;
  const replace = (from: number, to: number, piece: string) => {
    const el = area.current;
    const now = written();
    flushSync(() => update(now.slice(0, from) + piece + now.slice(to)));
    el?.focus();
    el?.setSelectionRange(from + piece.length, from + piece.length);
  };
  const insert = (piece: string) => {
    const el = area.current;
    const now = written();
    const from = el?.selectionStart ?? now.length;
    const gap = from > 0 && now[from - 1] !== '\n' ? '\n' : '';
    replace(from, el?.selectionEnd ?? from, `${gap}${piece}\n`);
  };
  const upload = async (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith('image/'));
    setUploading((n) => n + images.length);
    for (const file of images) {
      try {
        const { url } = await call<{ url: string }>(
          'POST',
          `${subject}/attachments?name=${encodeURIComponent(file.name || 'image.png')}`,
          file,
        );
        insert(`![](${url})`);
      } catch (e) {
        toast.error((e as Error).message);
      } finally {
        setUploading((n) => n - 1);
      }
    }
  };
  const readQuery = () => {
    const el = area.current;
    if (!el || el.selectionStart !== el.selectionEnd) return setQuery(null);
    const match = MENTION_AT_END.exec(el.value.slice(0, el.selectionStart));
    setQuery(match ? (match[1] ?? '') : null);
  };
  const mention = (p: Person) => {
    const el = area.current;
    if (!el || query === null) return;
    picked.current.push(p);
    replace(el.selectionStart - query.length, el.selectionStart, `${p.name} `);
    setQuery(null);
  };
  const submit = async (fn: Submit) => {
    const content = toIds(text.trim(), [...picked.current, ...people]);
    if (sending.current || uploading > 0) return;
    sending.current = true;
    setBusy(true);
    try {
      await fn(content);
      keep('');
      share('');
    } catch {
      // Whoever sends it tells why it failed, and the text stays.
    }
    sending.current = false;
    setBusy(false);
  };

  return (
    <div
      className="composer"
      ref={box}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        upload([...e.dataTransfer.files]);
      }}
    >
      <textarea
        ref={area}
        value={text}
        placeholder={placeholder}
        aria-label={placeholder}
        autoFocus={autoFocus}
        data-autofocus={autoFocus || undefined}
        rows={3}
        onChange={(e) => {
          update(e.target.value);
          readQuery();
        }}
        onBlur={() => window.setTimeout(() => setQuery(null), 150)}
        onPaste={(e) => {
          const files = [...e.clipboardData.files];
          if (files.length === 0) return;
          e.preventDefault();
          upload(files);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && onCancel) {
            e.stopPropagation();
            onCancel();
          }
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            e.currentTarget
              .closest('.composer')
              ?.querySelector<HTMLButtonElement>('.button.primary')
              ?.click();
          }
        }}
      />
      {query !== null && <Mentions query={query} people={people} onPick={mention} />}
      <div className="composer-bar">
        <button
          type="button"
          className="icon-button"
          aria-label="Add image"
          disabled={uploading > 0}
          onClick={() => picker.current?.click()}
        >
          <ImageIcon />
        </button>
        {suggestion !== undefined && (
          <button
            type="button"
            className="icon-button"
            aria-label="Suggest a change"
            onClick={() => insert(suggestionBlock(suggestion))}
          >
            <FileDiffIcon />
          </button>
        )}
        <input
          ref={picker}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            upload([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
        <span className="spacer" />
        {uploading > 0 && <span className="tone-muted">Uploading…</span>}
        {onCancel && (
          <button type="button" className="button cancel" onClick={onCancel}>
            Cancel
          </button>
        )}
        {actions({ text: text.trim(), busy: busy || uploading > 0, submit })}
      </div>
    </div>
  );
}

function Mentions({
  query,
  people,
  onPick,
}: {
  query: string;
  people: Person[];
  onPick: (p: Person) => void;
}) {
  const found = usePeople(query.trim());
  const matches = [...people, ...(found.data ?? [])]
    .filter((p, i, all) => all.findIndex((o) => o.id === p.id) === i)
    .filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase()))
    .slice(0, 6);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = list.current;
    const above = el?.parentElement?.getBoundingClientRect();
    const around = el?.closest('.scroll, .ticket-talk, .sheet-body, .diff-scroll')?.getBoundingClientRect();
    if (el && above && around)
      el.toggleAttribute('data-below', above.bottom - around.top < el.offsetHeight + BAR);
  });
  if (matches.length === 0) return null;
  return (
    <div className="mentions menu-rows" ref={list}>
      {matches.map((p) => (
        <button key={p.id} type="button" onPointerDown={(e) => e.preventDefault()} onClick={() => onPick(p)}>
          <Avatar person={p} />
          <span>{p.name}</span>
        </button>
      ))}
    </div>
  );
}
