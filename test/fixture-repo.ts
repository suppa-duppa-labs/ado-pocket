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

/** Without a `body` the file is removed. */
export type PushedFile = { path: string; body: string | Uint8Array | null };

/** Commits onto a branch of a bare repository, the way a push through the REST API does. */
export function commitFiles(
  dir: string,
  branch: { name: string; objectId: string },
  message: string,
  files: PushedFile[],
): string {
  const git = (args: string[], stdin?: string | Uint8Array) => {
    const run = Bun.spawnSync(['git', '-C', dir, ...args], {
      stdin: stdin === undefined ? 'ignore' : Buffer.from(stdin as Uint8Array),
      env: {
        ...process.env,
        GIT_INDEX_FILE: join(dir, 'pushed-index'),
        GIT_AUTHOR_NAME: 'Sam Reid',
        GIT_AUTHOR_EMAIL: 'sam@example.com',
        GIT_COMMITTER_NAME: 'Sam Reid',
        GIT_COMMITTER_EMAIL: 'sam@example.com',
        GIT_CONFIG_GLOBAL: '/dev/null',
      },
    });
    if (run.exitCode !== 0) throw new Error(run.stderr.toString());
    return run.stdout.toString().trim();
  };
  git(['read-tree', branch.objectId]);
  for (const { path, body } of files) {
    if (body === null) {
      git(['update-index', '--index-info'], `0 ${'0'.repeat(40)}\t${path}\n`);
      continue;
    }
    const blob = git(['hash-object', '-w', '--stdin'], body);
    git(['update-index', '--add', '--cacheinfo', `100644,${blob},${path}`]);
  }
  const sha = git(['commit-tree', git(['write-tree']), '-p', branch.objectId, '-m', message]);
  git(['update-ref', branch.name, sha]);
  return sha;
}

const numbered = (n: number, change: (i: number) => string | null = () => null) =>
  `${Array.from({ length: n }, (_, i) => change(i + 1) ?? `export const value${i + 1} = ${i + 1};`).join('\n')}\n`;

export function workingCopy(work: string) {
  mkdirSync(work, { recursive: true });
  let author = 'Ana Torres';
  let minute = 0;
  const git = (...args: string[]) => {
    const at = `2026-12-01T10:${String(minute++ % 60).padStart(2, '0')}:00Z`;
    const run = Bun.spawnSync(['git', '-C', work, ...args], {
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: author,
        GIT_AUTHOR_EMAIL: 'someone@example.com',
        GIT_AUTHOR_DATE: at,
        GIT_COMMITTER_NAME: author,
        GIT_COMMITTER_EMAIL: 'someone@example.com',
        GIT_COMMITTER_DATE: at,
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
  const change = (message: string, by = author) => {
    author = by;
    write(`src/${message.replaceAll(/\W+/g, '-').toLowerCase()}.ts`, numbered(12));
    return commit(message);
  };
  const merge = (branch: string, message: string, by = author) => {
    author = by;
    git('merge', '-q', '--no-ff', '-m', message, branch);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '-b', 'main');
  return { git, write, commit, change, merge };
}

export type ApiFixture = {
  prod: string;
  test: string;
  dev: string;
  pages: string;
  paged: string;
  totals: string;
};

export function buildApiFixture(root: string, repoId: string): ApiFixture {
  const work = join(root, 'api-work');
  const { git, change, merge } = workingCopy(work);
  const prod = change('Serve the orders');
  git('checkout', '-q', '-b', 'pages');
  change('Page through the orders', 'Lee Park');
  const pages = change('Keep the page in the address');
  git('checkout', '-q', 'main');
  const paged = merge('pages', 'Merged PR 84: Page through the orders');
  const totals = change(
    'Merged PR 86: Keep the orders of a deleted customer in the yearly totals',
    'Ana Torres',
  );
  change('Raise the memory limit', 'Sam Reid');
  const test = change('Merged PR 88: Load the orders in one pass', 'Ana Torres');
  const dev = change('Merged PR 89: Name the order that failed', 'Sam Reid');
  git('clone', '-q', '--bare', work, join(root, repoId));
  return { prod, test, dev, pages, paged, totals };
}

export function buildFixture(root: string, repoId: string): Fixture {
  const work = join(root, 'work');
  const { git, write, commit } = workingCopy(work);
  write('src/values.ts', numbered(200));
  write('src/old-name.ts', numbered(30));
  write('src/removed.py', 'def gone():\n    return 1\n');
  write('docs/shot.png', Buffer.from(PIXEL, 'base64'));
  write(
    'lib/table.ts',
    numbered(3000, (i) =>
      i === 2500 ? 'export const total = value100 + value2499; // the longest table' : null,
    ),
  );
  write('lib/table.min.js', `${'a();'.repeat(4000)}table(value100);${'b();'.repeat(4000)}\n`);
  write('lib/table.bin', Buffer.from([0, 1, 2, 3]));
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
