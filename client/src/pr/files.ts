import { skipToken, useQuery } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import type { ChangedFile, PrDetail } from '../../../shared/types';
import { useDrafts } from '../api';
import { splitPath } from '../format';
import { usePrefs } from '../prefs';
import { useSpace } from '../space';
import { isOpen } from '../Threads';

export type Folder = {
  path: string;
  /** Its own name after those of the folders that hold nothing else. */
  name: string;
  depth: number;
  files: ChangedFile[];
};
export type Row = { folder: Folder } | { file: ChangedFile; depth: number };

type Branch = { path: string; branches: Map<string, Branch>; inside: (Branch | ChangedFile)[] };

const isBranch = (x: Branch | ChangedFile | undefined): x is Branch => x !== undefined && 'inside' in x;
const branch = (path: string): Branch => ({ path, branches: new Map(), inside: [] });

function rowsIn({ path, inside }: Branch, depth: number): Row[] {
  const folders = inside.filter(isBranch).flatMap((x): Row[] => {
    let last = x;
    while (last.inside.length === 1 && isBranch(last.inside[0])) last = last.inside[0];
    const rows = rowsIn(last, depth + 1);
    const files = rows.flatMap((r) => ('file' in r ? [r.file] : []));
    return [{ folder: { path: last.path, name: last.path.slice(path.length), depth, files } }, ...rows];
  });
  return [...folders, ...inside.flatMap((x) => (isBranch(x) ? [] : [{ file: x, depth }]))];
}

/** The files in their folders, which come before the files beside them. */
export function treeOf(files: ChangedFile[]): Row[] {
  const root = branch('');
  for (const file of files) {
    let at = root;
    for (const part of splitPath(file.path)[0].split('/').slice(0, -1)) {
      let next = at.branches.get(part);
      if (!next) {
        next = branch(`${at.path}${part}/`);
        at.branches.set(part, next);
        at.inside.push(next);
      }
      at = next;
    }
    at.inside.push(file);
  }
  return rowsIn(root, 0);
}

export const inOrder = (files: ChangedFile[], inFolders: boolean) =>
  inFolders ? treeOf(files).flatMap((r) => ('file' in r ? [r.file] : [])) : files;

/** Whether there are test files to leave out, and something to review without them. */
export const hasSomeTests = (files: ChangedFile[]) => files.some((f) => f.test) && files.some((f) => !f.test);

const NO_FILES: ChangedFile[] = [];

/**
 * The files under review, in the order of the list. A test file that is left out is still there while it is `open`
 * or somebody waits for an answer in it.
 */
export function useShownFiles(pr: PrDetail | undefined, files = NO_FILES, open: string | null = null) {
  const { hideTests, inFolders } = usePrefs();
  const drafts = useDrafts(pr?.id ?? null).data;
  const threads = pr?.threads;
  const stays = useMemo(() => {
    const waiting = [...(threads?.filter(isOpen) ?? []), ...(drafts ?? [])].map((x) => x.anchor?.path);
    const all = !hasSomeTests(files);
    return (f: ChangedFile) =>
      all || !f.test || waiting.includes(f.path) || (f.oldPath !== null && waiting.includes(f.oldPath));
  }, [files, threads, drafts]);
  const shown = useMemo(() => {
    const left = hideTests ? files.filter((f) => f.path === open || stays(f)) : files;
    return inOrder(left, inFolders);
  }, [files, stays, hideTests, inFolders, open]);
  return { shown, stays };
}

const NONE_FOLDED: string[] = [];

/** Whether a folder is one of those that share a row. */
const isPartOf = ({ path, name }: Folder, folder: string) =>
  path.startsWith(folder) && folder.length > path.length - name.length;

/** The folders of a pull request that are folded, whichever layout shows them. */
export function useFolds(prId: number) {
  const { queryClient } = useSpace();
  const { data: folded = NONE_FOLDED } = useQuery<string[]>({
    queryKey: ['folds', prId],
    queryFn: skipToken,
    gcTime: Number.POSITIVE_INFINITY,
  });
  const change = useCallback(
    (to: (folded: string[]) => string[]) =>
      queryClient.setQueryData<string[]>(['folds', prId], (now = NONE_FOLDED) => to(now)),
    [queryClient, prId],
  );
  const isFolded = (folder: Folder) => folded.some((f) => isPartOf(folder, f));
  return {
    isFolded,
    toggle: (folder: Folder) =>
      change((now) => (isFolded(folder) ? now.filter((f) => !isPartOf(folder, f)) : [...now, folder.path])),
    reveal: useCallback((file: string) => change((now) => now.filter((f) => !file.startsWith(f))), [change]),
  };
}

export function unfolded(rows: Row[], isFolded: (folder: Folder) => boolean): Row[] {
  let within = '';
  return rows.filter((r) => {
    const path = 'folder' in r ? r.folder.path : r.file.path;
    if (within && path.startsWith(within)) return false;
    within = 'folder' in r && isFolded(r.folder) ? r.folder.path : '';
    return true;
  });
}
