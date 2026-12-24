import { expect, test } from 'bun:test';
import { contrast, TOKENS, themes } from '../shared/themes';

const pairs = [
  ['text', 'bg'],
  ['text', 'alt'],
  ['muted', 'bg'],
  ['muted', 'alt'],
  ['muted', 'selected'],
  ['link', 'bg'],
  ['good', 'bg'],
  ['bad', 'bg'],
  ['warn', 'bg'],
  ['on-accent', 'accent'],
  ['on-accent-muted', 'accent'],
  ['bar-text', 'bar'],
  ['bar-muted', 'bar'],
  ['t-m', 'add'],
  ['t-m', 'del'],
  ['t-k', 'add'],
  ['t-s', 'del'],
] as const;

for (const { name, light, dark } of themes) {
  test.each([
    ['light', light],
    ['dark', dark],
  ] as const)(`${name} %s is complete and readable`, (_, palette) => {
    for (const token of TOKENS) expect(palette[token]).toMatch(/^#[0-9a-f]{6}$/);
    for (const [ink, on] of pairs) {
      const ratio = contrast(palette[ink], palette[on]);
      if (ratio < 4.4) throw new Error(`${ink} on ${on} is ${ratio.toFixed(2)}`);
    }
  });
}
