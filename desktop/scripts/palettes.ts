import { join } from 'node:path';
import { type Palette, type Theme, TOKENS, themes } from '../../shared/themes';

const field = (token: string) => token.replaceAll('-', '_');
const color = (hex: string) => {
  const [r, g, b, a = 255] = (hex.slice(1).match(/../g) ?? []).map((h) => Number.parseInt(h, 16));
  return `ui.Color.srgb(${r}u8, ${g}u8, ${b}u8, ${(a / 255).toFixed(3)})`;
};
const palette = (p: Palette) =>
  `Palette {\n${TOKENS.map((t) => `            ${field(t)}: ${color(p[t])}`).join('\n')}\n        }`;

const eitherWay = (t: Theme) => `if dark { ${palette(t.dark)} } else { ${palette(t.light)} }`;
const [first, ...others] = themes;
if (!first) throw new Error('There are no themes');

const out = `// Generated from shared/themes.ts by scripts/palettes.ts.
namespace pocket

@derive(Copy)
pub struct Palette {
${TOKENS.map((t) => `    pub ${field(t)}: ui.Color`).join('\n')}
}

pub struct Theme { pub id: str, pub name: str }

pub fn themes() -> Vec<Theme> {
    [
${themes.map((t) => `        Theme { id: "${t.id}", name: "${t.name}" }`).join(',\n')},
    ]
}

pub fn palette_of(id: str, dark: bool) -> Palette {
${others.map((t) => `    if id == "${t.id}" {\n        return ${eitherWay(t)}\n    }`).join('\n')}
    ${eitherWay(first)}
}
`;
await Bun.write(join(import.meta.dir, '../src/palettes.blood'), out);
