import { type BundledLanguage, bundledLanguages, bundledLanguagesAlias, createHighlighter } from 'shiki';
import type { Token } from '../../shared/types';

const THEME = 'github-light-default';
const MAX_BYTES = 1_500_000;

const classes: Record<string, string> = {
  '#CF222E': 'k',
  '#0A3069': 's',
  '#0550AE': 'c',
  '#8250DF': 'f',
  '#953800': 'v',
  '#116329': 't',
  '#6E7781': 'm',
  '#59636E': 'm',
  '#82071E': 'e',
};

const byName: Record<string, string> = {
  dockerfile: 'docker',
  makefile: 'make',
  justfile: 'just',
  '.gitignore': 'ini',
  '.env': 'dotenv',
};

const byExtension: Record<string, string> = {
  tfvars: 'terraform',
  mts: 'typescript',
  cts: 'typescript',
  yml: 'yaml',
  ipynb: 'json',
  biml: 'xml',
  dtsx: 'xml',
  csproj: 'xml',
  lock: 'json',
};

const known = new Set([...Object.keys(bundledLanguages), ...Object.keys(bundledLanguagesAlias)]);

export function languageOf(path: string): string | null {
  const name = (path.split('/').at(-1) ?? '').toLowerCase();
  const ext = name.includes('.') ? (name.split('.').at(-1) ?? '') : '';
  const lang = byName[name] ?? byExtension[ext] ?? ext;
  return known.has(lang) ? lang : null;
}

const highlighter = createHighlighter({ themes: [THEME], langs: [] });

export async function highlight(code: string, path: string): Promise<Token[][]> {
  const clean = code.replaceAll('\r\n', '\n');
  const lang = languageOf(path);
  if (!lang || clean.length > MAX_BYTES) {
    return clean.split('\n').map((text) => (text ? [[text]] : []));
  }
  const shiki = await highlighter;
  await shiki.loadLanguage(lang as BundledLanguage);
  const lines = shiki.codeToTokensBase(clean, {
    lang: lang as BundledLanguage,
    theme: THEME,
    tokenizeMaxLineLength: 2000,
    tokenizeTimeLimit: 0,
  });
  return lines.map((line) => {
    const out: Token[] = [];
    for (const { content, color } of line) {
      const cls = classes[(color ?? '').toUpperCase().slice(0, 7)];
      const last = out.at(-1);
      if (last && last[1] === cls) last[0] += content;
      else out.push(cls ? [content, cls] : [content]);
    }
    return out;
  });
}
