import { useEffect } from 'react';
import { copyText } from './plain';
import { pressed } from './pressed';
import { useSpace } from './space';
import { toast } from './ui/Toast';

export const copyLink = (url: string) =>
  copyText(url).then(
    () => toast.success('Copied'),
    (e) => toast.error((e as Error).message),
  );

export function useCopyLinkKey(url: string | undefined) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (pressed(e) !== 'copyLink') return;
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
      const command = pressed(e);
      if (command !== 'undo' && command !== 'redo') return;
      if ((e.target as Element).closest('input, textarea, select')) return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      if (e.repeat) return;
      history[command]();
    };
    history.show(true);
    window.addEventListener('keydown', onKey);
    return () => {
      history.show(false);
      window.removeEventListener('keydown', onKey);
    };
  }, [history]);
}
