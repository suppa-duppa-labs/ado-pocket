import { diffWordsWithSpace } from 'diff';
import type { DiffLine, Hunk, Token } from '../../shared/types';

export type PlainLine = { t: ' ' | '+' | '-'; o: number | null; n: number | null; text: string };
export type PlainHunk = { context: string; oldStart: number; newStart: number; lines: PlainLine[] };
type Range = [start: number, end: number];

const HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/;

export function parsePatch(patch: string): PlainHunk[] {
  const hunks: PlainHunk[] = [];
  let hunk: PlainHunk | null = null;
  let o = 0;
  let n = 0;
  for (const raw of patch.split('\n')) {
    const header = HEADER.exec(raw);
    if (header) {
      o = Number(header[1]);
      n = Number(header[2]);
      hunk = { context: header[3] ?? '', oldStart: o, newStart: n, lines: [] };
      hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    const text = raw.slice(1).replace(/\r$/, '');
    if (raw[0] === '+') hunk.lines.push({ t: '+', o: null, n: n++, text });
    else if (raw[0] === '-') hunk.lines.push({ t: '-', o: o++, n: null, text });
    else if (raw[0] === ' ') hunk.lines.push({ t: ' ', o: o++, n: n++, text });
  }
  return hunks;
}

const MAX_WORD_DIFF = 600;

export function changedRanges(before: string, after: string): { before: Range[]; after: Range[] } | null {
  if (before.length > MAX_WORD_DIFF || after.length > MAX_WORD_DIFF) return null;
  const left: Range[] = [];
  const right: Range[] = [];
  let l = 0;
  let r = 0;
  let shared = 0;
  for (const part of diffWordsWithSpace(before, after)) {
    const size = part.value.length;
    if (part.removed) {
      left.push([l, l + size]);
      l += size;
    } else if (part.added) {
      right.push([r, r + size]);
      r += size;
    } else {
      shared += part.value.trim().length;
      l += size;
      r += size;
    }
  }
  const longest = Math.max(before.trim().length, after.trim().length);
  if (longest === 0 || shared / longest < 0.35) return null;
  return { before: left, after: right };
}

export function pairChanges(lines: PlainLine[]): Map<PlainLine, Range[]> {
  const marks = new Map<PlainLine, Range[]>();
  for (let i = 0; i < lines.length; ) {
    if (lines[i]?.t !== '-') {
      i++;
      continue;
    }
    const removed: PlainLine[] = [];
    const added: PlainLine[] = [];
    while (lines[i]?.t === '-') removed.push(lines[i++] as PlainLine);
    while (lines[i]?.t === '+') added.push(lines[i++] as PlainLine);
    if (removed.length !== added.length) continue;
    removed.forEach((line, k) => {
      const partner = added[k] as PlainLine;
      const ranges = changedRanges(line.text, partner.text);
      if (!ranges) return;
      marks.set(line, ranges.before);
      marks.set(partner, ranges.after);
    });
  }
  return marks;
}

export function applyRanges(tokens: Token[], ranges: Range[]): Token[] {
  if (ranges.length === 0) return tokens;
  const out: Token[] = [];
  let at = 0;
  for (const [text, cls] of tokens) {
    const end = at + text.length;
    let cursor = at;
    for (const [from, to] of ranges) {
      if (to <= cursor || from >= end) continue;
      const a = Math.max(from, cursor);
      const b = Math.min(to, end);
      if (a > cursor) out.push([text.slice(cursor - at, a - at), cls]);
      out.push([text.slice(a - at, b - at), cls, 1]);
      cursor = b;
    }
    if (cursor < end) out.push([text.slice(cursor - at), cls]);
    at = end;
  }
  return out;
}

export function buildHunks(hunks: PlainHunk[], before: Token[][] | null, after: Token[][] | null): Hunk[] {
  return hunks.map(({ lines, ...rest }) => {
    const marks = pairChanges(lines);
    return {
      ...rest,
      lines: lines.map((line): DiffLine => {
        const source = line.t === '-' ? before?.[(line.o ?? 0) - 1] : after?.[(line.n ?? 0) - 1];
        const matches = source && source.map((t) => t[0]).join('') === line.text;
        const tokens: Token[] = matches ? source : line.text ? [[line.text]] : [];
        return { t: line.t, o: line.o, n: line.n, s: applyRanges(tokens, marks.get(line) ?? []) };
      }),
    };
  });
}
