type Seed = {
  bg: string;
  alt: string;
  text: string;
  muted: string;
  line: string;
  accent: string;
  good: string;
  bad: string;
  warn: string;
  merged: string;
  syntax: [
    keyword: string,
    string: string,
    constant: string,
    func: string,
    variable: string,
    tag: string,
    comment: string,
    error: string,
  ];
};

export const TOKENS = [
  'bar',
  'bar-text',
  'bar-muted',
  'bar-line',
  'bar-hover',
  'bar-pick',
  'bg',
  'alt',
  'toolbar',
  'press',
  'text',
  'muted',
  'faint',
  'line',
  'field-line',
  'hover',
  'selected',
  'button',
  'accent',
  'accent-hover',
  'on-accent',
  'on-accent-muted',
  'danger',
  'danger-hover',
  'link',
  'good',
  'bad',
  'warn',
  'merged',
  'add',
  'add-gutter',
  'add-word',
  'del',
  'del-gutter',
  'del-word',
  'gap',
  'gap-gutter',
  'pick',
  'void',
  't-k',
  't-s',
  't-c',
  't-f',
  't-v',
  't-t',
  't-m',
  't-e',
] as const;
export type Token = (typeof TOKENS)[number];
export type Palette = Record<Token, string>;
export type ThemeId = 'github' | 'catppuccin' | 'gruvbox' | 'rose-pine' | 'solarized' | 'tokyo-night';
export type ColorTheme = { id: ThemeId; name: string; light: Palette; dark: Palette };

type Rgb = [number, number, number];
const parse = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const format = (c: Rgb) => `#${c.map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`;
export const mix = (from: string, to: string, share: number) => {
  const [a, b] = [parse(from), parse(to)];
  return format(a.map((n, i) => n + ((b[i] ?? 0) - n) * share) as Rgb);
};
const luminance = (hex: string) => {
  const [r, g, b] = parse(hex).map((n) => {
    const s = n / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const [low = 0, high = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};
function readable(color: string, on: string[], toward: string, least: number) {
  let share = 0;
  while (share < 1 && on.some((bg) => contrast(mix(color, toward, share), bg) < least)) share += 0.04;
  return mix(color, toward, Math.min(share, 1));
}

function palette(seed: Seed, barFrom: string, dark: boolean): Palette {
  const { bg, alt } = seed;
  const edge = dark ? '#ffffff' : '#000000';
  const text = readable(seed.text, [bg, alt], edge, 7);
  const add = mix(bg, seed.good, dark ? 0.18 : 0.14);
  const del = mix(bg, seed.bad, dark ? 0.18 : 0.12);
  const selected = mix(bg, seed.text, dark ? 0.14 : 0.1);
  const ink = (color: string, on = [bg, alt]) => readable(color, on, text, 4.5);
  const code = (color: string) => readable(color, [bg, add, del], text, 4.5);
  const fill = (color: string) => readable(color, ['#ffffff'], '#000000', 4.5);
  const inked = dark && contrast(seed.accent, alt) >= 4.5;
  const accent = inked ? seed.accent : fill(seed.accent);
  const onAccent = inked ? alt : '#ffffff';
  const danger = fill(seed.bad);
  const [k, s, c, f, v, t, m, e] = seed.syntax;
  return {
    bar: barFrom,
    'bar-text': '#ffffff',
    'bar-muted': readable(mix(barFrom, '#ffffff', 0.7), [barFrom], '#ffffff', 7),
    'bar-line': mix(barFrom, '#000000', 0.4),
    'bar-hover': mix(barFrom, '#ffffff', 0.07),
    'bar-pick': mix(barFrom, '#ffffff', 0.28),
    bg,
    alt,
    toolbar: alt,
    press: mix(alt, seed.text, 0.1),
    text,
    muted: ink(seed.muted, [bg, alt, selected]),
    faint: readable(mix(seed.muted, bg, 0.3), [bg, alt], text, 3),
    line: seed.line,
    'field-line': mix(seed.line, seed.text, 0.16),
    hover: mix(bg, seed.text, 0.05),
    selected,
    button: dark ? mix(bg, seed.text, 0.12) : alt,
    accent,
    'accent-hover': mix(accent, '#000000', 0.14),
    'on-accent': onAccent,
    'on-accent-muted': readable(mix(onAccent, accent, 0.16), [accent], onAccent, 4.5),
    danger,
    'danger-hover': mix(danger, '#000000', 0.14),
    link: ink(seed.accent),
    good: ink(seed.good),
    bad: ink(seed.bad),
    warn: ink(seed.warn),
    merged: ink(seed.merged),
    add,
    'add-gutter': mix(bg, seed.good, dark ? 0.28 : 0.24),
    'add-word': mix(bg, seed.good, dark ? 0.42 : 0.36),
    del,
    'del-gutter': mix(bg, seed.bad, dark ? 0.28 : 0.22),
    'del-word': mix(bg, seed.bad, dark ? 0.44 : 0.34),
    gap: mix(bg, seed.accent, dark ? 0.14 : 0.08),
    'gap-gutter': mix(bg, seed.accent, dark ? 0.24 : 0.17),
    pick: mix(bg, seed.warn, dark ? 0.28 : 0.26),
    void: alt,
    't-k': code(k),
    't-s': code(s),
    't-c': code(c),
    't-f': code(f),
    't-v': code(v),
    't-t': code(t),
    't-m': code(m),
    't-e': code(e),
  };
}

const theme = (id: ThemeId, name: string, light: Seed, dark: Seed): ColorTheme => ({
  id,
  name,
  light: palette(light, dark.alt, false),
  dark: palette(dark, dark.alt, true),
});

const github: ColorTheme = {
  id: 'github',
  name: 'GitHub',
  light: {
    bar: '#24292e',
    'bar-text': '#ffffff',
    'bar-muted': '#d1d5da',
    'bar-line': '#141414',
    'bar-hover': '#2f363d',
    'bar-pick': '#636c76',
    bg: '#ffffff',
    alt: '#f6f8fa',
    toolbar: '#f6f8fa',
    press: '#e7eaee',
    text: '#24292e',
    muted: '#57606a',
    faint: '#8c959f',
    line: '#e1e4e8',
    'field-line': '#c9d1d9',
    hover: '#f3f4f6',
    selected: '#ebeef1',
    button: '#f6f8fa',
    accent: '#0366d6',
    'accent-hover': '#0256b9',
    'on-accent': '#ffffff',
    'on-accent-muted': '#dbe9ff',
    danger: '#cb2431',
    'danger-hover': '#b01f2b',
    link: '#0366d6',
    good: '#1a7f37',
    bad: '#cb2431',
    warn: '#9a6700',
    merged: '#8250df',
    add: '#e6ffed',
    'add-gutter': '#cdffd8',
    'add-word': '#acf2bd',
    del: '#ffeef0',
    'del-gutter': '#ffdce0',
    'del-word': '#fdb8c0',
    gap: '#f1f8ff',
    'gap-gutter': '#dbedff',
    pick: '#fff5b1',
    void: '#f6f8fa',
    't-k': '#cf222e',
    't-s': '#0a3069',
    't-c': '#0550ae',
    't-f': '#6f42c1',
    't-v': '#953800',
    't-t': '#116329',
    't-m': '#57606a',
    't-e': '#82071e',
  },
  dark: {
    bar: '#1b1f23',
    'bar-text': '#ffffff',
    'bar-muted': '#d1d5da',
    'bar-line': '#141414',
    'bar-hover': '#2f363d',
    'bar-pick': '#636c76',
    bg: '#24292e',
    alt: '#1f2428',
    toolbar: '#1b1f23',
    press: '#30363d',
    text: '#e1e4e8',
    muted: '#a3abb4',
    faint: '#7c8691',
    line: '#14171a',
    'field-line': '#4a525b',
    hover: '#2b3137',
    selected: '#343b43',
    button: '#343b43',
    accent: '#0366d6',
    'accent-hover': '#0256b9',
    'on-accent': '#ffffff',
    'on-accent-muted': '#dbe9ff',
    danger: '#cb2431',
    'danger-hover': '#b01f2b',
    link: '#79b8ff',
    good: '#4fc26b',
    bad: '#ff7b81',
    warn: '#e3b341',
    merged: '#b392f0',
    add: '#213d2e',
    'add-gutter': '#245236',
    'add-word': '#2e7344',
    del: '#43282d',
    'del-gutter': '#5b2d33',
    'del-word': '#8a3940',
    gap: '#243447',
    'gap-gutter': '#26405c',
    pick: '#4d4524',
    void: '#1f2428',
    't-k': '#ff8d85',
    't-s': '#a5d6ff',
    't-c': '#79c0ff',
    't-f': '#d2a8ff',
    't-v': '#ffa657',
    't-t': '#7ee787',
    't-m': '#a3abb4',
    't-e': '#ffa198',
  },
};

export const themes: ColorTheme[] = [
  github,
  theme(
    'catppuccin',
    'Catppuccin',
    {
      bg: '#eff1f5',
      alt: '#e6e9ef',
      text: '#4c4f69',
      muted: '#6c6f85',
      line: '#ccd0da',
      accent: '#8839ef',
      good: '#40a02b',
      bad: '#d20f39',
      warn: '#df8e1d',
      merged: '#8839ef',
      syntax: ['#8839ef', '#40a02b', '#fe640b', '#1e66f5', '#4c4f69', '#179299', '#7c7f93', '#d20f39'],
    },
    {
      bg: '#1e1e2e',
      alt: '#181825',
      text: '#cdd6f4',
      muted: '#a6adc8',
      line: '#11111b',
      accent: '#cba6f7',
      good: '#a6e3a1',
      bad: '#f38ba8',
      warn: '#f9e2af',
      merged: '#cba6f7',
      syntax: ['#cba6f7', '#a6e3a1', '#fab387', '#89b4fa', '#cdd6f4', '#94e2d5', '#9399b2', '#f38ba8'],
    },
  ),
  theme(
    'gruvbox',
    'Gruvbox',
    {
      bg: '#fbf1c7',
      alt: '#f2e5bc',
      text: '#3c3836',
      muted: '#665c54',
      line: '#d5c4a1',
      accent: '#af3a03',
      good: '#79740e',
      bad: '#9d0006',
      warn: '#b57614',
      merged: '#8f3f71',
      syntax: ['#9d0006', '#79740e', '#8f3f71', '#427b58', '#076678', '#b57614', '#7c6f64', '#9d0006'],
    },
    {
      bg: '#282828',
      alt: '#1d2021',
      text: '#ebdbb2',
      muted: '#bdae93',
      line: '#161819',
      accent: '#fe8019',
      good: '#b8bb26',
      bad: '#fb4934',
      warn: '#fabd2f',
      merged: '#d3869b',
      syntax: ['#fb4934', '#b8bb26', '#d3869b', '#8ec07c', '#83a598', '#fabd2f', '#a89984', '#fb4934'],
    },
  ),
  theme(
    'rose-pine',
    'Rosé Pine',
    {
      bg: '#fffaf3',
      alt: '#faf4ed',
      text: '#575279',
      muted: '#797593',
      line: '#dfdad9',
      accent: '#907aa9',
      good: '#286983',
      bad: '#b4637a',
      warn: '#ea9d34',
      merged: '#907aa9',
      syntax: ['#286983', '#ea9d34', '#d7827e', '#d7827e', '#575279', '#56949f', '#9893a5', '#b4637a'],
    },
    {
      bg: '#1f1d2e',
      alt: '#191724',
      text: '#e0def4',
      muted: '#908caa',
      line: '#12101b',
      accent: '#c4a7e7',
      good: '#9ccfd8',
      bad: '#eb6f92',
      warn: '#f6c177',
      merged: '#c4a7e7',
      syntax: ['#3e8fb0', '#f6c177', '#ebbcba', '#ebbcba', '#e0def4', '#9ccfd8', '#908caa', '#eb6f92'],
    },
  ),
  theme(
    'solarized',
    'Solarized',
    {
      bg: '#fdf6e3',
      alt: '#eee8d5',
      text: '#073642',
      muted: '#586e75',
      line: '#ddd6c1',
      accent: '#268bd2',
      good: '#859900',
      bad: '#dc322f',
      warn: '#b58900',
      merged: '#6c71c4',
      syntax: ['#859900', '#2aa198', '#d33682', '#268bd2', '#586e75', '#b58900', '#839496', '#dc322f'],
    },
    {
      bg: '#002b36',
      alt: '#073642',
      text: '#eee8d5',
      muted: '#93a1a1',
      line: '#00212b',
      accent: '#268bd2',
      good: '#859900',
      bad: '#dc322f',
      warn: '#b58900',
      merged: '#6c71c4',
      syntax: ['#859900', '#2aa198', '#d33682', '#268bd2', '#93a1a1', '#b58900', '#839496', '#dc322f'],
    },
  ),
  theme(
    'tokyo-night',
    'Tokyo Night',
    {
      bg: '#e6e7ed',
      alt: '#d6d8df',
      text: '#343b58',
      muted: '#565a6e',
      line: '#c1c5d2',
      accent: '#2959aa',
      good: '#33635c',
      bad: '#8c4351',
      warn: '#8f5e15',
      merged: '#5a3e8e',
      syntax: ['#65359d', '#385f0d', '#965027', '#2959aa', '#343b58', '#8c4351', '#6c6e75', '#8c4351'],
    },
    {
      bg: '#1a1b26',
      alt: '#16161e',
      text: '#c0caf5',
      muted: '#a9b1d6',
      line: '#0f0f14',
      accent: '#7aa2f7',
      good: '#9ece6a',
      bad: '#f7768e',
      warn: '#e0af68',
      merged: '#bb9af7',
      syntax: ['#bb9af7', '#9ece6a', '#ff9e64', '#7aa2f7', '#c0caf5', '#f7768e', '#787c99', '#f7768e'],
    },
  ),
];

export const themeOf = (id: string) => themes.find((t) => t.id === id) ?? github;
