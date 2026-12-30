import { currentPrefs } from './prefs';
import { type CommandId, commandFor } from './shortcuts';

export const IS_MAC = /^Mac/.test(navigator.platform);

const isField = (target: EventTarget | null) =>
  target instanceof Element && target.closest('input, textarea, select') !== null;

export const pressed = (e: KeyboardEvent): CommandId | null =>
  commandFor(currentPrefs().shortcuts, e, IS_MAC, isField(e.target));
