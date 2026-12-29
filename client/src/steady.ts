import {
  type FocusEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ListedPr } from '../../shared/types';

const TOUCHED_MS = 10_000;

/** Whether someone points at a list, touched it a moment ago or goes through it with the keyboard. */
export function useInUse(covered: boolean) {
  const [inUse, setInUse] = useState(false);
  const timer = useRef(0);
  const use = (forMs?: number) => {
    window.clearTimeout(timer.current);
    if (forMs) timer.current = window.setTimeout(() => setInUse(false), forMs);
    setInUse(true);
  };
  const leave = () => {
    window.clearTimeout(timer.current);
    setInUse(false);
  };
  useEffect(() => {
    if (covered) setInUse(false);
  }, [covered]);
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      setInUse(false);
    },
    [],
  );
  const point = (e: PointerEvent) => use(e.pointerType === 'mouse' ? undefined : TOUCHED_MS);
  return {
    inUse,
    leave,
    handlers: {
      onPointerOver: point,
      onPointerDown: point,
      onPointerLeave: (e: PointerEvent) => e.pointerType === 'mouse' && leave(),
      onFocus: (e: FocusEvent) => e.target.matches(':focus-visible') && use(),
      onBlur: (e: FocusEvent) => !e.currentTarget.contains(e.relatedTarget) && leave(),
    },
  };
}

/** When each open pull request was last active. While the list is in use the times stay, and so the order by them. */
export function useActivity(prs: ListedPr[] | undefined, inUse: boolean): Map<number, string> {
  const shown = useRef(new Map<number, string>());
  return useMemo(() => {
    const before = inUse ? shown.current : null;
    shown.current = new Map(prs?.map((pr) => [pr.id, before?.get(pr.id) ?? pr.activeAt ?? pr.createdAt]));
    return shown.current;
  }, [prs, inUse]);
}

/** Gives the keyboard to the row that takes the place of the focused one when that goes. */
export function useFocusKept() {
  const list = useRef<HTMLDivElement>(null);
  const focused = useRef<{ row: HTMLElement; at: number } | null>(null);
  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>('.pr-row') ?? [])];
  useLayoutEffect(() => {
    const was = focused.current;
    if (!was) return;
    if (was.row.isConnected) {
      was.at = rows().indexOf(was.row);
      return;
    }
    focused.current = null;
    if (document.activeElement === document.body)
      rows()
        .slice(0, was.at + 1)
        .at(-1)
        ?.focus();
  });
  const onFocus = (e: FocusEvent<HTMLElement>) => {
    const row = e.target.closest<HTMLElement>('.pr-row');
    focused.current = row && { row, at: rows().indexOf(row) };
  };
  return { list, onFocus };
}
