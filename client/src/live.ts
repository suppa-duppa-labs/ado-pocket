import { useEffect } from 'react';
import type { ServerEvent } from '../../shared/types';
import { queryClient } from './api';

const RECONNECT_MS = 3000;

function apply(event: ServerEvent) {
  if (event.type === 'list') queryClient.invalidateQueries({ queryKey: ['prs'] });
  if (event.type === 'pr') {
    queryClient.invalidateQueries({ queryKey: ['pr', event.id] });
    queryClient.invalidateQueries({ queryKey: ['drafts', event.id] });
  }
  if (event.type === 'runs') {
    for (const key of ['runs', 'environments', 'prRuns']) queryClient.invalidateQueries({ queryKey: [key] });
  }
  if (event.type === 'run') queryClient.invalidateQueries({ queryKey: ['run', event.id] });
  if (event.type === 'azure') queryClient.invalidateQueries();
}

const catchUp = () => {
  for (const key of ['session', 'prs', 'pr', 'files', 'drafts', 'runs', 'run', 'prRuns', 'environments']) {
    queryClient.invalidateQueries({ queryKey: [key] });
  }
};

export function useLiveUpdates(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let source: EventSource | null = null;
    let retry = 0;
    let opened = false;

    const connect = () => {
      source?.close();
      source = new EventSource('/api/events');
      source.onopen = () => {
        if (opened) catchUp();
        opened = true;
      };
      source.onmessage = (e) => apply(JSON.parse(e.data) as ServerEvent);
      source.onerror = () => {
        source?.close();
        window.clearTimeout(retry);
        retry = window.setTimeout(connect, RECONNECT_MS);
      };
    };
    const onVisibility = () => {
      window.clearTimeout(retry);
      if (document.visibilityState === 'visible') connect();
      else source?.close();
    };
    connect();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearTimeout(retry);
      source?.close();
    };
  }, [enabled]);
}
