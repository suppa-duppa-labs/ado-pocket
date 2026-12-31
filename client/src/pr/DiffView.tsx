import { FoldDownIcon, FoldUpIcon, PlusIcon, UnfoldIcon, XIcon } from '@primer/octicons-react';
import {
  memo,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  ChangedFile,
  DiffLine,
  Draft,
  FileDiff,
  PrDetail,
  Side,
  Thread,
  Token,
} from '../../../shared/types';
import { type FileSet, fetchLines, useDiff, useDrafts } from '../api';
import { usePrefs } from '../prefs';
import { rem } from '../size';
import { useSpace } from '../space';
import { DraftCard, NewCommentBox, ThreadCard } from '../Threads';
import { useKept, useKeptPlace } from '../turning';
import { Bones, Failure } from '../ui/bits';
import { usePhone, useTouch } from '../ui/hooks';
import { Sheet, type SheetHandle } from '../ui/Sheet';
import { toast } from '../ui/Toast';
import { useBrought } from './bring';
import { ImageDiff } from './ImageDiff';
import { SelectedText } from './SelectedText';
import { Tokens } from './Tokens';

const CHUNK = 60;
export const LINE_HEIGHT = 20;
const EXPAND_ALL_BELOW = 40;
const EXPAND_STEP = 20;
const HEAVY = 4000;

type Notes = Map<string, { threads: Thread[]; drafts: Draft[] }>;
type Selection = { side: Side; anchor: number; start: number; end: number; writing: boolean };
type Pair = { left: DiffLine | null; right: DiffLine | null };
type Gap = { from: number; to: number; shift: number; context: string; last: boolean };
type Block = { key: string; lines: DiffLine[] } | { key: string; gap: Gap };

const placeOf = (line: DiffLine): { side: Side; at: number } =>
  line.t === '-' ? { side: 'left', at: line.o ?? 0 } : { side: 'right', at: line.n ?? 0 };

type Props = { pr: PrDetail; set: FileSet; file: ChangedFile; onSearch: (text: string) => void };

export function DiffView({ pr, set, file, onSearch }: Props) {
  const { ignoreSpace } = usePrefs();
  const diff = useDiff(pr.repo.id, set, file, ignoreSpace);
  const [accepted, setAccepted] = useKept(`accepted/${pr.id}/${file.path}`, false);
  if (diff.isPending) {
    return (
      <div className="diff-scroll">
        <Bones rows={16} />
      </div>
    );
  }
  if (diff.isError) return <Failure error={diff.error} onRetry={diff.refetch} />;
  if (diff.data.kind === 'image') return <ImageDiff repoId={pr.repo.id} file={file} />;
  if (diff.data.kind === 'binary') return <p className="empty">Binary file</p>;
  if (diff.data.kind === 'unchanged') {
    return (
      <p className="empty">
        {file.status === 'renamed' ? `Renamed from ${file.oldPath}` : 'No visible changes'}
      </p>
    );
  }
  const size = file.additions + file.deletions;
  if (size > HEAVY && !accepted) {
    return (
      <div className="empty">
        <button type="button" className="button" onClick={() => setAccepted(true)}>
          Show {size.toLocaleString('en-GB')} changed lines
        </button>
      </div>
    );
  }
  return <TextDiff pr={pr} set={set} file={file} onSearch={onSearch} diff={diff.data} />;
}

type TextFileDiff = Extract<FileDiff, { kind: 'text' }>;

function lastNumber(diff: TextFileDiff) {
  let oldTotal = diff.newTotal;
  for (const { t } of diff.hunks.flatMap((h) => h.lines)) {
    if (t === '+') oldTotal--;
    if (t === '-') oldTotal++;
  }
  return Math.max(diff.newTotal, oldTotal);
}

function buildBlocks(diff: TextFileDiff, extra: Map<number, DiffLine>): Block[] {
  const blocks: Block[] = [];
  let run: DiffLine[] = [];
  const flush = () => {
    for (let i = 0; i < run.length; i += CHUNK) {
      const lines = run.slice(i, i + CHUNK);
      const first = lines[0];
      blocks.push({ key: `${first?.t}${first?.o}:${first?.n}`, lines });
    }
    run = [];
  };
  const bridge = (from: number, to: number, shift: number, context: string, last: boolean) => {
    let start = from;
    let end = to;
    while (start <= end && extra.has(start)) run.push(extra.get(start++) as DiffLine);
    const tail: DiffLine[] = [];
    while (end >= start && extra.has(end)) tail.unshift(extra.get(end--) as DiffLine);
    if (start <= end) {
      flush();
      blocks.push({ key: `gap${from}`, gap: { from: start, to: end, shift, context, last } });
    }
    run.push(...tail);
  };
  let next = 1;
  let shift = 0;
  for (const hunk of diff.hunks) {
    const start = hunk.lines.find((l) => l.n !== null)?.n ?? hunk.newStart + 1;
    bridge(next, start - 1, shift, hunk.context, false);
    run.push(...hunk.lines);
    next = (hunk.lines.findLast((l) => l.n !== null)?.n ?? start - 1) + 1;
    const lastOld = hunk.lines.findLast((l) => l.o !== null)?.o ?? hunk.oldStart - 1;
    shift = lastOld + 1 - next;
  }
  if (diff.newTotal > 0) bridge(next, diff.newTotal, shift, '', true);
  flush();
  return blocks;
}

function pairUp(lines: DiffLine[]): Pair[] {
  const pairs: Pair[] = [];
  for (let i = 0; i < lines.length; ) {
    const line = lines[i] as DiffLine;
    if (line.t === ' ') {
      pairs.push({ left: line, right: line });
      i++;
      continue;
    }
    const left: DiffLine[] = [];
    const right: DiffLine[] = [];
    while (lines[i]?.t === '-') left.push(lines[i++] as DiffLine);
    while (lines[i]?.t === '+') right.push(lines[i++] as DiffLine);
    for (let k = 0; k < Math.max(left.length, right.length); k++) {
      pairs.push({ left: left[k] ?? null, right: right[k] ?? null });
    }
  }
  return pairs;
}

const CODE_OF: Record<string, string> = {
  both: '.ln .c',
  left: '.pair > .ln:first-child .c',
  right: '.pair > .ln:last-child .c',
};

/** Takes only code of the side that was pressed: browsers add line breaks for the comments between the lines. */
function copyCode(e: React.ClipboardEvent<HTMLElement>) {
  const code = CODE_OF[e.currentTarget.dataset.from ?? ''];
  const selection = window.getSelection();
  if (!code || !selection?.rangeCount || (e.target as HTMLElement).closest('.line-notes')) return;
  const range = selection.getRangeAt(0);
  const lines = [...e.currentTarget.querySelectorAll(code)]
    .filter((line) => range.intersectsNode(line))
    .map((line) => {
      const part = document.createRange();
      part.selectNodeContents(line);
      if (line.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset);
      if (line.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset);
      return part.toString();
    })
    .filter((text) => text !== '')
    .map((text) => text.replace('\n', ''));
  if (lines.length === 0) return;
  e.clipboardData.setData('text/plain', lines.join('\n'));
  e.preventDefault();
}

function TextDiff({ pr, set, file, onSearch, diff }: Props & { diff: TextFileDiff }) {
  const space = useSpace();
  const { wrap, split } = usePrefs();
  const phone = usePhone();
  const touch = useTouch();
  const drafts = useDrafts(pr.id).data;
  const scroller = useRef<HTMLDivElement>(null);
  const adder = useRef<HTMLButtonElement>(null);
  const hadText = useRef(false);
  const own = `diff/${set.base}${set.head}${file.path}`;
  const body = useRef<HTMLDivElement>(null);
  useKeptPlace(own, body);
  const [extra, setExtra] = useKept(`${own}/lines`, new Map<number, DiffLine>());
  const [selection, setSelection] = useKept<Selection | null>(`${own}/selection`, null);

  const sides = { right: set.head === pr.headSha, left: set.base === pr.baseSha };
  const blocks = useMemo(() => buildBlocks(diff, extra), [diff, extra]);
  const visible = useMemo(() => {
    const keys = new Set<string>();
    for (const b of blocks) {
      if (!('lines' in b)) continue;
      for (const l of b.lines) {
        if (l.n !== null) keys.add(`right:${l.n}`);
        if (l.o !== null) keys.add(`left:${l.o}`);
      }
    }
    return keys;
  }, [blocks]);

  const { notes, orphans, here } = useMemo(() => {
    const placed: Notes = new Map();
    const found: Thread[] = [];
    const lost: Thread[] = [];
    const slot = (key: string) => {
      const found = placed.get(key) ?? { threads: [], drafts: [] };
      placed.set(key, found);
      return found;
    };
    const isHere = (path: string | undefined) =>
      path === file.path || (path !== undefined && path === file.oldPath);
    for (const t of pr.threads) {
      if (!isHere(t.anchor?.path)) continue;
      found.push(t);
      const a = t.anchor;
      const key = a && 'side' in a ? `${a.side}:${a.end}` : '';
      if (a && 'side' in a && sides[a.side] && visible.has(key)) slot(key).threads.push(t);
      else lost.push(t);
    }
    for (const d of drafts ?? []) {
      if (isHere(d.anchor?.path) && d.anchor && 'side' in d.anchor) {
        slot(`${d.anchor.side}:${d.anchor.end}`).drafts.push(d);
      }
    }
    return { notes: placed, orphans: lost, here: found };
  }, [pr.threads, drafts, visible, file, sides.left, sides.right]);
  const chunkOf = useCallback(
    ({ anchor }: Thread) => {
      if (!anchor || !('side' in anchor)) return null;
      const at = blocks
        .filter((b) => 'lines' in b)
        .findIndex((b) => b.lines.some((l) => (anchor.side === 'left' ? l.o : l.n) === anchor.end));
      return body.current?.querySelectorAll('.chunk')[at];
    },
    [blocks],
  );
  useBrought(scroller, here, chunkOf);

  const expand = async (gap: Gap, from: number, to: number) => {
    if (!file.newSha) return;
    try {
      const lines = await fetchLines(space, pr.repo.id, file.path, file.newSha, from, to);
      setExtra((now) => {
        const next = new Map(now);
        lines.forEach((s: Token[], i) => {
          const n = from + i;
          next.set(n, { t: ' ', o: n + gap.shift, n, s });
        });
        return next;
      });
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const lineAt = (target: EventTarget | null) => {
    const el = (target as HTMLElement | null)?.closest<HTMLElement>('.ln[data-at]');
    if (!el) return null;
    const side = el.dataset.side as Side;
    return sides[side] ? { el, side, at: Number(el.dataset.at) } : null;
  };
  const tap = (e: React.MouseEvent) => {
    if (!touch || hadText.current || !window.getSelection()?.isCollapsed) return;
    const hit = lineAt(e.target);
    if (!hit) return;
    setSelection((now) => {
      if (!now || now.side !== hit.side) {
        return { side: hit.side, anchor: hit.at, start: hit.at, end: hit.at, writing: false };
      }
      if (now.start === hit.at && now.end === hit.at) return null;
      return { ...now, start: Math.min(now.anchor, hit.at), end: Math.max(now.anchor, hit.at) };
    });
  };
  const hover = (e: React.MouseEvent) => {
    const button = adder.current;
    if (touch || !button || button.contains(e.target as Node)) return;
    const hit = lineAt(e.target);
    button.hidden = !hit;
    if (!hit) return;
    button.dataset.side = hit.side;
    button.dataset.at = String(hit.at);
    button.style.top = `${hit.el.offsetTop}px`;
    const code = hit.el.querySelector<HTMLElement>('.c');
    const sticky = (scroller.current?.scrollLeft ?? 0) * (split ? 0 : 1);
    button.style.left = `${(split ? hit.el.offsetLeft : 0) + (code?.offsetLeft ?? 0) - (split ? hit.el.offsetLeft : 0) + sticky}px`;
  };
  const startDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    const side = e.currentTarget.dataset.side as Side;
    const anchor = Number(e.currentTarget.dataset.at);
    let current: Selection = { side, anchor, start: anchor, end: anchor, writing: false };
    setSelection(current);
    const move = (ev: PointerEvent) => {
      const hit = lineAt(document.elementFromPoint(ev.clientX, ev.clientY));
      if (hit?.side !== side) return;
      current = { ...current, start: Math.min(anchor, hit.at), end: Math.max(anchor, hit.at) };
      setSelection(current);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      setSelection({ ...current, writing: true });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
  };

  const selectedText = useMemo(() => {
    if (!selection) return '';
    const text: string[] = [];
    for (const b of blocks) {
      if (!('lines' in b)) continue;
      for (const l of b.lines) {
        const at = selection.side === 'left' ? l.o : l.n;
        if (at !== null && at >= selection.start && at <= selection.end)
          text.push(l.s.map((t) => t[0]).join(''));
      }
    }
    return text.join('\n');
  }, [selection, blocks]);

  const box = (onDone: () => void) =>
    selection && (
      <NewCommentBox
        pr={pr}
        draft={{
          anchor: { path: file.path, side: selection.side, start: selection.start, end: selection.end },
        }}
        suggestion={selection.side === 'right' ? selectedText : undefined}
        storageKey={`new:${pr.id}:${file.path}:${selection.side}:${selection.end}`}
        onDone={onDone}
        autoFocus
      />
    );
  const where =
    selection &&
    (selection.start === selection.end
      ? `Line ${selection.end}`
      : `Lines ${selection.start}-${selection.end}`);
  const columns = split && !phone;
  const width = wrap || columns ? undefined : `calc(${diff.longest + 2}ch + var(--gutters))`;
  const digits = useMemo(() => `${lastNumber(diff)}`.length, [diff]);

  return (
    <>
      <div className="diff-scroll" ref={scroller}>
        {orphans.length > 0 && (
          <div className="orphans">
            {orphans.map((t) => (
              <ThreadCard key={t.id} pr={pr} thread={t} showPlace inAllChanges={sides.left && sides.right} />
            ))}
          </div>
        )}
        <div
          className="diff"
          ref={body}
          data-wrap={wrap || columns || undefined}
          data-split={columns || undefined}
          style={{ '--digits': digits, minWidth: width } as React.CSSProperties}
          onPointerDown={(e) => {
            hadText.current = window.getSelection()?.isCollapsed === false;
            if (e.button !== 0) return;
            const pressed = (e.target as HTMLElement).closest('.ln');
            const side = pressed?.previousElementSibling ? 'right' : 'left';
            e.currentTarget.dataset.from = pressed ? (columns ? side : 'both') : '';
          }}
          onCopy={copyCode}
          onClick={pr.canEdit ? tap : undefined}
          onMouseOver={pr.canEdit ? hover : undefined}
          onMouseLeave={() => {
            if (adder.current) adder.current.hidden = true;
          }}
          onFocus={() => {}}
        >
          {!touch && (
            <button
              ref={adder}
              type="button"
              className="add-comment"
              aria-label="Comment"
              hidden
              onPointerDown={startDrag}
            >
              <PlusIcon />
            </button>
          )}
          {blocks.map((b, i) =>
            'gap' in b ? (
              <GapRow key={b.key} gap={b.gap} onExpand={file.newSha ? expand : null} />
            ) : (
              <Lazy key={b.key} root={scroller} lines={b.lines.length} eager={i < 3}>
                <Chunk
                  lines={b.lines}
                  split={columns}
                  notes={notes}
                  pr={pr}
                  selection={selection}
                  composer={!phone && selection?.writing ? box(() => setSelection(null)) : null}
                />
              </Lazy>
            ),
          )}
        </div>
      </div>
      <SelectedText scroller={scroller} onSearch={onSearch} />
      {touch && selection && !selection.writing && (
        <div className="selection-bar">
          <span>{where}</span>
          <button
            type="button"
            className="button primary"
            onClick={() => setSelection({ ...selection, writing: true })}
          >
            Comment
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Clear selection"
            onClick={() => setSelection(null)}
          >
            <XIcon />
          </button>
        </div>
      )}
      {phone && selection?.writing && (
        <LinesSheet title={where ?? ''} code={selectedText} onClose={() => setSelection(null)}>
          {box}
        </LinesSheet>
      )}
    </>
  );
}

function GapRow({
  gap,
  onExpand,
}: {
  gap: Gap;
  onExpand: ((g: Gap, from: number, to: number) => void) | null;
}) {
  const size = gap.to - gap.from + 1;
  const whole = size <= EXPAND_ALL_BELOW;
  const first = gap.from === 1;
  return (
    <div className="gap">
      <span className="gap-buttons">
        {onExpand && whole && (
          <button
            type="button"
            aria-label={`Show ${size} lines`}
            onClick={() => onExpand(gap, gap.from, gap.to)}
          >
            <UnfoldIcon />
          </button>
        )}
        {onExpand && !whole && !first && (
          <button
            type="button"
            aria-label="Show lines below"
            onClick={() => onExpand(gap, gap.from, gap.from + EXPAND_STEP - 1)}
          >
            <FoldDownIcon />
          </button>
        )}
        {onExpand && !whole && !gap.last && (
          <button
            type="button"
            aria-label="Show lines above"
            onClick={() => onExpand(gap, gap.to - EXPAND_STEP + 1, gap.to)}
          >
            <FoldUpIcon />
          </button>
        )}
      </span>
      <code>{gap.context}</code>
    </div>
  );
}

export function Lazy({
  root,
  lines,
  eager,
  children,
}: {
  root: RefObject<HTMLDivElement | null>;
  lines: number;
  eager: boolean;
  children: ReactNode;
}) {
  const [shown, setShown] = useState(eager);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (shown || !box.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setShown(true);
      },
      { root: root.current, rootMargin: '1600px 0px' },
    );
    observer.observe(box.current);
    return () => observer.disconnect();
  }, [shown, root]);
  return (
    <div ref={box} className="chunk" style={shown ? undefined : { height: rem(lines * LINE_HEIGHT) }}>
      {shown && children}
    </div>
  );
}

type ChunkProps = {
  lines: DiffLine[];
  split: boolean;
  notes: Notes;
  pr: PrDetail;
  selection: Selection | null;
  composer: ReactNode;
};

const covers = (s: Selection | null, line: DiffLine | null) => {
  if (!s || !line) return false;
  const at = s.side === 'left' ? line.o : line.n;
  return at !== null && at >= s.start && at <= s.end && !(s.side === 'left' && line.t === ' ');
};
const touches = ({ selection, lines }: ChunkProps) => lines.some((l) => covers(selection, l));

const Chunk = memo(
  function Chunk({ lines, split, notes, pr, selection, composer }: ChunkProps) {
    const after = (line: DiffLine | null) => {
      if (!line) return null;
      const keys = [line.o !== null && `left:${line.o}`, line.n !== null && `right:${line.n}`];
      const found = keys.flatMap((k) => (k ? (notes.get(k) ?? []) : []));
      const { side, at } = placeOf(line);
      const here = composer && selection?.side === side && selection.end === at;
      if (found.length === 0 && !here) return null;
      return (
        <div className="line-notes">
          {found.flatMap((f) => f.threads.map((t) => <ThreadCard key={t.id} pr={pr} thread={t} />))}
          {found.flatMap((f) => f.drafts.map((d) => <DraftCard key={d.id} pr={pr} draft={d} />))}
          {here && composer}
        </div>
      );
    };
    if (!split) {
      return lines.map((line) => (
        <Unified key={`${line.t}${line.o}:${line.n}`} line={line} selected={covers(selection, line)}>
          {after(line)}
        </Unified>
      ));
    }
    return pairUp(lines).map(({ left, right }) => (
      <div key={`${left?.o}:${right?.n}`}>
        <div className="pair">
          <Half line={left} old selected={covers(selection, left)} />
          <Half line={right} selected={covers(selection, right)} />
        </div>
        {left !== right && after(left)}
        {after(right)}
      </div>
    ));
  },
  (a, b) =>
    a.lines === b.lines &&
    a.split === b.split &&
    a.notes === b.notes &&
    a.pr === b.pr &&
    ((a.selection === b.selection && a.composer === b.composer) || (!touches(a) && !touches(b))),
);

function Unified({ line, selected, children }: { line: DiffLine; selected: boolean; children: ReactNode }) {
  const { side, at } = placeOf(line);
  return (
    <>
      <div className="ln" data-t={line.t} data-side={side} data-at={at} data-selected={selected || undefined}>
        <span className="g old">{line.o}</span>
        <span className="g new">{line.n ?? (line.t === '-' ? line.o : null)}</span>
        <code className="c">
          <Tokens tokens={line.s} />
        </code>
      </div>
      {children}
    </>
  );
}

function Half({ line, old, selected }: { line: DiffLine | null; old?: boolean; selected: boolean }) {
  if (!line) return <div className="ln void" />;
  const { side, at } = placeOf(line);
  return (
    <div className="ln" data-t={line.t} data-side={side} data-at={at} data-selected={selected || undefined}>
      <span className="g">{old ? line.o : line.n}</span>
      <code className="c">
        <Tokens tokens={line.s} />
      </code>
    </div>
  );
}

type LinesProps = {
  title: string;
  code: string;
  onClose: () => void;
  children: (onDone: () => void) => ReactNode;
};

function LinesSheet({ title, code, onClose, children }: LinesProps) {
  const sheet = useRef<SheetHandle>(null);
  return (
    <Sheet ref={sheet} title={title} onClose={onClose}>
      <pre className="sheet-code">{code}</pre>
      {children(() => sheet.current?.close())}
    </Sheet>
  );
}
