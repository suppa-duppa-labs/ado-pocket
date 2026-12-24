import { FileDiffIcon, ImageIcon } from '@primer/octicons-react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import type { Person } from '../../shared/types';
import { call, usePeople } from './api';
import { Avatar } from './ui/bits';
import { toast } from './ui/Toast';

const MENTION_AT_END = /(?:^|\s)@([\p{L}][\p{L} .'-]{0,30})?$/u;

type Props = {
  prId: number;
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

const saved = {
  read: (key: string) => localStorage.getItem(`text:${key}`),
  write: (key: string, value: string) =>
    value ? localStorage.setItem(`text:${key}`, value) : localStorage.removeItem(`text:${key}`),
};

export function toNames(content: string, mentions: Record<string, string>): string {
  return content.replace(/@<([0-9A-F-]{36})>/gi, (raw, id: string) => {
    const name = mentions[id.toLowerCase()];
    return name ? `@${name}` : raw;
  });
}

function toIds(text: string, people: Person[]): string {
  return [...people]
    .sort((a, b) => b.name.length - a.name.length)
    .reduce((out, p) => out.replaceAll(`@${p.name}`, `@<${p.id.toUpperCase()}>`), text);
}

export function Composer(props: Props) {
  const {
    prId,
    storageKey,
    placeholder,
    people,
    initial = '',
    suggestion,
    autoFocus,
    onCancel,
    actions,
  } = props;
  const [text, setText] = useState(() => saved.read(storageKey) ?? initial);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(0);
  const [query, setQuery] = useState<string | null>(null);
  const picked = useRef<Person[]>([]);
  const area = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const update = (value: string) => {
    setText(value);
    saved.write(storageKey, value === initial ? '' : value);
  };
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    if (text) el.style.height = `${el.scrollHeight + 2}px`;
  }, [text]);

  const insert = (piece: string) => {
    const el = area.current;
    const at = el?.selectionStart ?? text.length;
    const before = text.slice(0, at);
    const gap = before && !before.endsWith('\n') ? '\n' : '';
    update(`${before}${gap}${piece}\n${text.slice(el?.selectionEnd ?? at)}`);
    el?.focus();
  };
  const upload = async (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith('image/'));
    setUploading((n) => n + images.length);
    for (const file of images) {
      try {
        const { url } = await call<{ url: string }>(
          'POST',
          `/prs/${prId}/attachments?name=${encodeURIComponent(file.name || 'image.png')}`,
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
    const at = el.selectionStart - query.length;
    picked.current.push(p);
    const next = `${text.slice(0, at)}${p.name} ${text.slice(el.selectionStart)}`;
    update(next);
    setQuery(null);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(at + p.name.length + 1, at + p.name.length + 1);
    });
  };
  const submit = async (fn: Submit) => {
    const content = toIds(text.trim(), [...picked.current, ...people]);
    if (busy || uploading > 0) return;
    setBusy(true);
    try {
      await fn(content);
      saved.write(storageKey, '');
      setText('');
    } catch {
      setBusy(false);
      return;
    }
    setBusy(false);
  };

  return (
    <div
      className="composer"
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
            onClick={() => insert(`\`\`\`suggestion\n${suggestion}\n\`\`\``)}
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
  if (matches.length === 0) return null;
  return (
    <div className="mentions menu-rows">
      {matches.map((p) => (
        <button key={p.id} type="button" onPointerDown={(e) => e.preventDefault()} onClick={() => onPick(p)}>
          <Avatar person={p} />
          <span>{p.name}</span>
        </button>
      ))}
    </div>
  );
}
