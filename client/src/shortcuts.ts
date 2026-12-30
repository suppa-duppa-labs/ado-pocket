const SPACES = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

type Listed = { id: string; name: string; group: string; keys: readonly string[] };

/** Every command with a shortcut. `mod` is Command on a Mac and Ctrl elsewhere. */
export const COMMANDS = [
  { id: 'copyLink', name: 'Copy link', group: 'General', keys: ['shift+mod+c'] },
  { id: 'undo', name: 'Undo', group: 'General', keys: ['mod+z'] },
  { id: 'redo', name: 'Redo', group: 'General', keys: ['shift+mod+z'] },
  { id: 'nextFile', name: 'Next file', group: 'Files', keys: ['j', 'ArrowDown'] },
  { id: 'previousFile', name: 'Previous file', group: 'Files', keys: ['k', 'ArrowUp'] },
  { id: 'viewed', name: 'Viewed', group: 'Files', keys: ['v'] },
  { id: 'searchCode', name: 'Search code', group: 'Files', keys: ['/'] },
  { id: 'compare', name: 'Compare images', group: 'Images', keys: ['c'] },
  ...SPACES.map((n) => ({
    id: `space${n}` as const,
    name: `Space ${n}`,
    group: 'Spaces' as const,
    keys: [`${n}`],
  })),
] as const satisfies readonly Listed[];

export type Command = (typeof COMMANDS)[number];
export type CommandId = Command['id'];
/** The keys of the commands that were changed; one without keys has an empty list. */
export type Shortcuts = Partial<Record<CommandId, string[]>>;
export type Press = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>;

export const commandOf = (id: CommandId) => COMMANDS.find((c) => c.id === id) as Command;
export const keysOf = (own: Shortcuts, id: CommandId): readonly string[] => own[id] ?? commandOf(id).keys;
export const spaceCommand = (at: number): CommandId | undefined =>
  COMMANDS.find((c) => c.id === `space${at + 1}`)?.id;
export const isChanged = (own: Shortcuts, id: CommandId) => own[id] !== undefined;
export const holderOf = (own: Shortcuts, combo: string): CommandId | undefined =>
  COMMANDS.find((c) => keysOf(own, c.id).includes(combo))?.id;

/** Gives a command its keys, and takes them from the commands that had them. */
export function assign(own: Shortcuts, id: CommandId, keys: readonly string[]): Shortcuts {
  const next: Shortcuts = {};
  for (const command of COMMANDS) {
    const before = keysOf(own, command.id);
    const now = command.id === id ? [...new Set(keys)] : before.filter((k) => !keys.includes(k));
    if (now.join(' ') !== command.keys.join(' ')) next[command.id] = now;
  }
  return next;
}

const MODIFIER_KEYS = /^(Shift|Control|Alt|AltGraph|Meta|OS|CapsLock|NumLock|ScrollLock|Fn|FnLock)$/;
const UNKNOWN_KEYS = /^(Dead|Process|Unidentified)$/;
const isLetter = (key: string) => /^\p{L}$/u.test(key);

/** Other alphabets have no such letter, so there the key in its place counts, as it does for what Option types. */
function keyOf({ key, code, altKey }: Press): string | null {
  const [, letter, digit] = /^(?:Key([A-Z])|Digit(\d))$/.exec(code) ?? [];
  const foreign = /^\P{ASCII}$/u.test(key) || (altKey && key === 'Dead');
  if (foreign && letter) return letter.toLowerCase();
  if (foreign && altKey && digit) return digit;
  if (MODIFIER_KEYS.test(key) || UNKNOWN_KEYS.test(key)) return null;
  return key === ' ' ? 'Space' : [...key].length === 1 ? key.toLowerCase() : key;
}

/** What was pressed, as in `shift+mod+c`, or null while only modifiers are held. */
export function comboOf(press: Press, mac: boolean): string | null {
  const key = keyOf(press);
  if (key === null) return null;
  const { metaKey, ctrlKey, altKey, shiftKey } = press;
  const typesSymbol = [...key].length === 1 && !isLetter(key) && !metaKey && !ctrlKey && !altKey;
  const held = [
    mac && ctrlKey && 'ctrl',
    !mac && metaKey && 'meta',
    altKey && 'alt',
    shiftKey && !typesSymbol && 'shift',
    (mac ? metaKey : ctrlKey) && 'mod',
  ];
  return [...held.filter(Boolean), key].join('+');
}

function split(combo: string) {
  const [prefix = ''] = /^(?:(?:ctrl|meta|alt|shift|mod)\+)*/.exec(combo) ?? [];
  return { held: prefix.split('+').filter(Boolean), key: combo.slice(prefix.length) };
}

/** The command that a press asks for. Without Command or Ctrl it writes in a field, so there it asks for none. */
export function commandFor(own: Shortcuts, press: Press, mac: boolean, typing: boolean): CommandId | null {
  const combo = comboOf(press, mac);
  if (combo === null) return null;
  // Control does what Command does on a Mac, unless a command has it.
  const meant = holderOf(own, combo) || !mac ? combo : combo.replace(/^ctrl\+((?:alt\+|shift\+)*)/, '$1mod+');
  if (typing && !split(meant).held.includes('mod')) return null;
  return holderOf(own, meant) ?? null;
}

const CONTROL_KEYS =
  /^(Enter|Escape|Tab|Space|Backspace|Delete|Insert|Home|End|PageUp|PageDown|ArrowLeft|ArrowRight|ContextMenu|Clear)$/;
const BROWSER_KEYS: Record<string, RegExp> = {
  '': /^F([13567]|1[0-2])$/,
  mod: /^([bdfghijlmnopqrstuwy\d[\],=+-]|F\d+)$/,
  'shift+mod': /^([abdghijmnopqrstwy=+_-]|F\d+)$/,
  'alt+mod': /^([bcdhijlmuw]|F\d+)$/,
};
const MAC_KEYS: Record<string, RegExp> = {
  ctrl: /^(Arrow(Up|Down)|F\d+)$/,
  'ctrl+mod': /^[dfq]$/,
  'shift+mod': /^([3-6#$%^]|F\d+)$/,
  mod: /^[`h]$/,
};

/** What a combination is used for that a command cannot have, or null when it can. Its own keys it can always have back. */
export function refusal(id: CommandId, combo: string, mac: boolean): string | null {
  if ((commandOf(id).keys as readonly string[]).includes(combo)) return null;
  const { held, key } = split(combo);
  const mods = held.join('+');
  if (CONTROL_KEYS.test(key) || (/^Arrow/.test(key) && mods !== 'alt' && mods !== 'ctrl'))
    return 'for typing';
  if (/^mod\+[acvxz]$|^shift\+mod\+[vz]$/.test(combo)) return 'for typing';
  if (!mac && held.includes('alt') && held.includes('mod')) return 'for typing';
  if (held.includes('meta') || (mac && MAC_KEYS[mods]?.test(key))) return mac ? 'by macOS' : 'by the system';
  if (!mac && mods === 'alt' && /^([bdefhstv]|F\d+)$/.test(key)) return 'by the browser';
  return BROWSER_KEYS[mods]?.test(key) ? 'by the browser' : null;
}

const SIGNS: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };
const MAC_HELD: Record<string, string> = { ctrl: '⌃', alt: '⌥', shift: '⇧', mod: '⌘' };
const HELD: Record<string, string> = { alt: 'Alt', shift: 'Shift', mod: 'Ctrl' };

export function labelOf(combo: string, mac: boolean): string {
  const { held, key } = split(combo);
  const name = SIGNS[key] ?? (key.length > 1 ? key : key.toUpperCase());
  if (mac) return held.map((h) => MAC_HELD[h]).join('') + name;
  const order = ['mod', 'alt', 'shift'].filter((h) => held.includes(h));
  return [...order.map((h) => HELD[h]), name].join('+');
}
