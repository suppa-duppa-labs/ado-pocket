import { expect, test } from 'bun:test';
import { contrast, type Palette, TOKENS, type Token, themes } from '../shared/themes';

function expectContrast(palette: Palette, ink: Token, on: Token, least: number) {
  const ratio = contrast(palette[ink], palette[on]);
  if (ratio < least) throw new Error(`${ink} on ${on} is ${ratio.toFixed(3)}`);
}

const paper = ['bg', 'alt', 'hover', 'selected'] as const;
const code = ['bg', 'add', 'del', 'add-word', 'del-word', 'pick'] as const;

const readable = [
  ['text', [...paper, 'press', 'gap', 'button', 'toolbar', 'bar-pick', ...code]],
  ['muted', [...paper, 'press', 'gap', 'add-gutter', 'del-gutter', 'pick', 'button', 'toolbar']],
  ['link', [...paper, 'gap']],
  ['good', paper],
  ['bad', [...paper, 'del']],
  ['warn', ['bg', 'alt', 'hover']],
  ['merged', ['bg', 'alt', 'hover']],
  ['on-accent', ['accent', 'accent-hover']],
  ['on-accent-muted', ['accent']],
  ['bar-text', ['bar', 'bar-hover']],
  ['bar-muted', ['bar', 'bar-hover']],
  ...(['t-k', 't-s', 't-c', 't-f', 't-v', 't-t', 't-m', 't-e'] as const).map((ink) => [ink, code] as const),
] as const;

for (const { name, light, dark } of themes) {
  test.each([
    ['light', light],
    ['dark', dark],
  ] as const)(`${name} %s is complete and readable`, (_, palette) => {
    for (const token of TOKENS) expect(palette[token]).toMatch(/^#[0-9a-f]{6}$/);
    for (const [ink, under] of readable) {
      for (const on of under) expectContrast(palette, ink, on, 4.5);
    }
    for (const on of paper) {
      expectContrast(palette, 'faint', on, 3);
      expectContrast(palette, 'merged', on, 3);
    }
  });
}
