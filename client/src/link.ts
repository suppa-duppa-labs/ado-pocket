import { useEffect } from 'react';
import { copyText } from './plain';
import { useSpace } from './space';
import { toast } from './ui/Toast';

export const copyLink = (url: string) =>
  copyText(url).then(
    () => toast.success('Copied'),
    (e) => toast.error((e as Error).message),
  );

/** Other alphabets have no such letter, so there the key in its place counts. */
const isLetter = ({ key, code }: KeyboardEvent, letter: string) =>
  key.toLowerCase() === letter || (code === `Key${letter.toUpperCase()}` && /^\P{ASCII}$/u.test(key));

export function useCopyLinkKey(url: string | undefined) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !e.shiftKey || e.altKey || !isLetter(e, 'c')) return;
      e.preventDefault();
      if (url && !e.repeat) copyLink(url);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [url]);
}

export function useUndoKeys() {
  const { history } = useSpace();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || !isLetter(e, 'z')) return;
      if ((e.target as Element).closest('input, textarea, select')) return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      if (e.repeat) return;
      if (e.shiftKey) history.redo();
      else history.undo();
    };
    history.show(true);
    window.addEventListener('keydown', onKey);
    return () => {
      history.show(false);
      window.removeEventListener('keydown', onKey);
    };
  }, [history]);
}
