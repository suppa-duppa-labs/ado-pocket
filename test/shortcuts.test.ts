import { expect, test } from 'bun:test';
import {
  assign,
  COMMANDS,
  comboOf,
  commandFor,
  keysOf,
  labelOf,
  type Press,
  refusal,
} from '../client/src/shortcuts';

const press = (key: string, more: Partial<Press> = {}): Press => ({
  key,
  code: '',
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...more,
});

test('no two commands start with the same keys, and none with keys that would be refused', () => {
  const all = COMMANDS.flatMap((c) => [...c.keys] as string[]);
  expect(new Set(all).size).toBe(all.length);
  for (const mac of [true, false])
    for (const { id, keys } of COMMANDS) for (const combo of keys) expect(refusal(id, combo, mac)).toBeNull();
});

test('a press asks for its command by the letter on any keyboard', () => {
  const copy = { ctrlKey: true, shiftKey: true };
  expect(commandFor({}, press('C', { ...copy, code: 'KeyC' }), false, true)).toBe('copyLink');
  expect(commandFor({}, press('С', { ...copy, code: 'KeyC' }), false, true)).toBe('copyLink');
  expect(commandFor({}, press('C', { ...copy, code: 'KeyI' }), false, true)).toBe('copyLink');
  expect(commandFor({}, press('J', { ...copy, code: 'KeyC' }), false, true)).toBeNull();
  expect(commandFor({}, press('/', { shiftKey: true, code: 'Digit7' }), false, false)).toBe('searchCode');
  expect(commandFor({}, press('1', { shiftKey: true, code: 'Digit1' }), false, false)).toBe('space1');
  expect(commandFor({}, press('J', { shiftKey: true, code: 'KeyJ' }), false, false)).toBeNull();
});

test('Control does what Command does on a Mac until a command has it', () => {
  const control = press('z', { ctrlKey: true, code: 'KeyZ' });
  expect(commandFor({}, control, true, false)).toBe('undo');
  expect(commandFor({}, press('z', { metaKey: true, code: 'KeyZ' }), true, false)).toBe('undo');
  expect(commandFor({ viewed: ['ctrl+z'] }, control, true, false)).toBe('viewed');
});

test('keys that write do nothing in a field', () => {
  expect(commandFor({ copyLink: ['y'] }, press('y', { code: 'KeyY' }), false, true)).toBeNull();
  expect(commandFor({ copyLink: ['y'] }, press('y', { code: 'KeyY' }), false, false)).toBe('copyLink');
  const option = press('ł', { altKey: true, code: 'KeyL' });
  expect(comboOf(option, true)).toBe('alt+l');
  expect(commandFor({ copyLink: ['alt+l'] }, option, true, true)).toBeNull();
});

test('modifiers alone are not a combination yet', () => {
  expect(comboOf(press('Shift', { shiftKey: true, code: 'ShiftLeft' }), true)).toBeNull();
  expect(comboOf(press('Dead', { code: 'Quote' }), true)).toBeNull();
  expect(comboOf(press('Dead', { altKey: true, code: 'KeyE' }), true)).toBe('alt+e');
});

test('keys move from the command that had them, and defaults are not kept', () => {
  const moved = assign({}, 'viewed', ['j']);
  expect(moved).toEqual({ viewed: ['j'], nextFile: ['ArrowDown'] });
  expect(assign(moved, 'nextFile', ['j', 'ArrowDown'])).toEqual({ viewed: [] });
  expect(assign({ viewed: [] }, 'viewed', ['v'])).toEqual({});
  expect(keysOf({ viewed: [] }, 'viewed')).toEqual([]);
});

test('keys of the browser, the system and typing are refused, but a command can have its own back', () => {
  for (const combo of ['mod+a', 'mod+z', 'Enter', 'Tab', 'shift+Tab', 'Space', 'ArrowLeft', 'mod+ArrowDown'])
    expect(refusal('viewed', combo, true)).toBe('for typing');
  for (const combo of ['mod+t', 'mod+r', 'mod+1', 'shift+mod+n', 'F5'])
    expect(refusal('viewed', combo, false)).toBe('by the browser');
  expect(refusal('viewed', 'ctrl+ArrowUp', true)).toBe('by macOS');
  expect(refusal('viewed', 'meta+k', false)).toBe('by the system');
  expect(refusal('viewed', 'alt+mod+q', false)).toBe('for typing');
  expect(refusal('undo', 'mod+z', true)).toBeNull();
  for (const combo of ['x', 'shift+x', 'mod+k', 'alt+ArrowDown', '?'])
    expect(refusal('viewed', combo, true)).toBeNull();
});

test('keys are written as on the computer in use', () => {
  expect(labelOf('shift+mod+c', true)).toBe('⇧⌘C');
  expect(labelOf('shift+mod+c', false)).toBe('Ctrl+Shift+C');
  expect(labelOf('ArrowDown', false)).toBe('↓');
  expect(labelOf('mod++', false)).toBe('Ctrl++');
});

test('the Mac app calls the same commands the same', async () => {
  const table = await Bun.file(new URL('../desktop/src/shortcuts.blood', import.meta.url)).text();
  const names = new Map(
    [...table.matchAll(/id: "(\w+)", name: "([^"]+)"/g)].map(([, id, name]) => [id, name]),
  );
  expect(names.size).toBeGreaterThan(0);
  for (const { id, name, group } of COMMANDS) if (group !== 'Spaces') expect(names.get(id)).toBe(name);
  expect(table).toContain('name: "Space $n"');
});
