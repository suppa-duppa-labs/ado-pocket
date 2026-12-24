import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

export type Fixture = {
  base: string;
  update1: string;
  update2: string;
  mineHead: string;
  files: string[];
};

const numbered = (n: number, change: (i: number) => string | null = () => null) =>
  `${Array.from({ length: n }, (_, i) => change(i + 1) ?? `export const value${i + 1} = ${i + 1};`).join('\n')}\n`;

export function buildFixture(root: string, repoId: string): Fixture {
  const work = join(root, 'work');
  mkdirSync(work, { recursive: true });
  const git = (...args: string[]) => {
    const run = Bun.spawnSync(['git', '-C', work, ...args], {
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Ana Torres',
        GIT_AUTHOR_EMAIL: 'ana@example.com',
        GIT_COMMITTER_NAME: 'Ana Torres',
        GIT_COMMITTER_EMAIL: 'ana@example.com',
        GIT_CONFIG_GLOBAL: '/dev/null',
      },
    });
    if (run.exitCode !== 0) throw new Error(run.stderr.toString());
    return run.stdout.toString().trim();
  };
  const write = (path: string, body: string | Uint8Array) => {
    mkdirSync(dirname(join(work, path)), { recursive: true });
    writeFileSync(join(work, path), body);
  };
  const commit = (message: string) => {
    git('add', '-A');
    git('commit', '-q', '-m', message);
    return git('rev-parse', 'HEAD');
  };

  git('init', '-q', '-b', 'main');
  write('src/values.ts', numbered(200));
  write('src/old-name.ts', numbered(30));
  write('src/removed.py', 'def gone():\n    return 1\n');
  write('docs/shot.png', Buffer.from(PIXEL, 'base64'));
  const base = commit('Start');

  git('checkout', '-q', '-b', 'feature/values');
  write(
    'src/values.ts',
    numbered(200, (i) => (i === 100 ? 'export const value100 = "one hundred";' : null)),
  );
  write('src/added.sql', 'select id, name\nfrom customers\nwhere active = 1;\n');
  git('mv', 'src/old-name.ts', 'src/new-name.ts');
  git('rm', '-q', 'src/removed.py');
  write('docs/shot.png', Buffer.concat([Buffer.from(PIXEL, 'base64'), Buffer.from([0])]));
  const update1 = commit('Spell out one hundred');
  write('src/added.sql', 'select id, name, email\nfrom customers\nwhere active = 1;\n');
  const update2 = commit('Add email');

  git('checkout', '-q', '-b', 'fix/mine', base);
  write(
    'src/values.ts',
    numbered(200, (i) => (i === 5 ? 'export const value5 = 55;' : null)),
  );
  const mineHead = commit('Correct value five');
  git('checkout', '-q', 'main');
  git('clone', '-q', '--bare', work, join(root, repoId));
  return {
    base,
    update1,
    update2,
    mineHead,
    files: ['docs/shot.png', 'src/added.sql', 'src/new-name.ts', 'src/removed.py', 'src/values.ts'],
  };
}
