import type { QueryClient } from '@tanstack/react-query';
import { createContext, useContext } from 'react';
import type { FurtherStore } from './board/further';
import type { Moves } from './board/moves';
import type { Folds } from './folds';
import type { History } from './history';
import type { SpacePrefsStore } from './prefs';
import type { Call } from './request';
import type { Navigation } from './router';
import type { SpaceStorage } from './storage';
import type { Kept } from './turning';

/**
 * One space in this app: whatever a component asks, keeps or opens through it stays in that space, also when
 * the answer comes while another space is on screen.
 */
export type SpaceClient = {
  id: string;
  call: Call;
  /** The address of a request, for pictures and other things that the browser reads by itself. */
  url: (path: string) => string;
  /** The address of a page, for links. */
  href: (path: string) => string;
  queryClient: QueryClient;
  restored: Promise<void>;
  storage: SpaceStorage;
  prefs: SpacePrefsStore;
  navigation: Navigation;
  history: History;
  moves: Moves;
  further: FurtherStore;
  kept: Kept;
  folds: Folds;
};

export const SpaceContext = createContext<SpaceClient>(undefined as unknown as SpaceClient);
export const useSpace = () => useContext(SpaceContext);
