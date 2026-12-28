import { Database } from 'bun:sqlite';
import { chmodSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type {
  ChangedFile,
  CodeFile,
  Draft,
  Following,
  FoundPrs,
  ListedPr,
  PrDetail,
  RunDetail,
  Session,
} from '../../shared/types';
import { CAST, type Cast, type World } from '../world';

export const BEFORE = process.env.BEFORE_DIR || import.meta.dir;
/** Stands for the address of the made-up world, which has another port every time. */
const WORLD = 'http://world.example';
/** Moved forward by the age of the files on restoring, so that sessions do not run out as the files age. */
const MOVING = { sessions: 'seen_at', invitations: 'expires_at' };

/** The made-up world with access tokens in the organization that everything was written in. */
export const cast: Cast = {
  ...CAST,
  organizations: {
    ...CAST.organizations,
    northwind: {
      ...(CAST.organizations.northwind as Cast['organizations'][string]),
      tokens: { name: 'Noor Haddad', prefix: 'northwind-' },
    },
  },
};

export type GitCopy = { remote: string; gc: string };
export type Answers = Awaited<ReturnType<typeof answers>>;
export type Kept = {
  cookie: string;
  files: string[];
  gitCopies: Record<string, GitCopy>;
  answers: Answers;
};
export type MacSettings = {
  home: string;
  web: string;
  session: string;
  account: { kind: 'microsoft' } | { kind: 'token'; organization: string; token: string } | null;
  project: { organization: string; tenant: string | null; id: string; name: string } | null;
  phone: 'wifi' | null;
};
export type MacKept = Kept & { settings: MacSettings };
/** `mac` is a Mac app with a Microsoft sign-in, and `token` one with an access token. */
export type Wrote = { at: number; server: Kept; mac: MacKept; token: MacKept };

/** The access tokens as the Mac app hands them over from the Keychain. */
export const tokensOf = ({ account }: MacSettings): Record<string, string> =>
  account?.kind === 'token' ? { first: account.token } : {};

export const wrote = (world: World): Wrote =>
  JSON.parse(readFileSync(join(BEFORE, 'wrote.json'), 'utf8').replaceAll(WORLD, world.url));

export const portable = (world: World, text: string) => text.replaceAll(world.url, WORLD);

export function dump(dir: string, databases: string[]): string {
  return databases
    .map((path) => {
      const db = new Database(join(dir, path), { readonly: true });
      const tables = db
        .query<{ name: string; sql: string }, []>(
          "SELECT name, sql FROM sqlite_master WHERE type = 'table' ORDER BY rowid",
        )
        .all();
      const lines = tables.flatMap(({ name, sql }) => {
        const columns = db.query<{ name: string }, []>(`PRAGMA table_info(${name})`).all();
        const quoted = columns.map((c) => `quote(${c.name})`).join(" || ', ' || ");
        const rows = db.query<{ row: string }, []>(`SELECT ${quoted} AS row FROM ${name} ORDER BY rowid`);
        return [`${sql};`, ...rows.all().map(({ row }) => `INSERT INTO ${name} VALUES (${row});`)];
      });
      db.close();
      return [`-- database: ${path}`, ...lines, ''].join('\n');
    })
    .join('');
}

export function restore(dir: string, name: 'server' | 'mac' | 'token', world: World) {
  const text = readFileSync(join(BEFORE, `${name}.sql`), 'utf8').replaceAll(WORLD, world.url);
  const late = Date.now() - wrote(world).at;
  for (const part of text.split(/^-- database: /m).slice(1)) {
    const end = part.indexOf('\n');
    const file = join(dir, part.slice(0, end));
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    const db = new Database(file, { create: true });
    chmodSync(file, 0o600);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec(part.slice(end + 1));
    for (const [table, column] of Object.entries(MOVING))
      if (db.query('SELECT 1 FROM sqlite_master WHERE name = ?').get(table))
        db.query(`UPDATE ${table} SET ${column} = ${column} + ?`).run(late);
    db.close();
  }
}

export function gitConfig(copy: string, key: string): string {
  return Bun.spawnSync(['git', '-C', copy, 'config', key]).stdout.toString().trim();
}

/** The copies of repositories that the files of a data folder name, made the way the version before made them. */
export function restoreGitCopies(folder: string, copies: Record<string, GitCopy>, world: World) {
  for (const [repo, { remote, gc }] of Object.entries(copies)) {
    const [organization = ''] = remote.slice(world.url.length + 1).split('/');
    const from = join(world.dir, 'organizations', organization, repo);
    if (!existsSync(from)) throw new Error(`The world has no repository ${repo}`);
    const to = join(folder, 'repos', `${repo}.git`);
    Bun.spawnSync(['git', 'clone', '--quiet', '--bare', from, to]);
    Bun.spawnSync(['git', '-C', to, 'config', 'remote.origin.url', remote]);
    Bun.spawnSync(['git', '-C', to, 'config', 'gc.auto', gc]);
  }
}

/** What a person finds in their project, asked the same way of both versions. */
export async function answers(get: <T>(path: string) => Promise<T>) {
  const session = await get<Session>('/session');
  const { prs } = await get<{ prs: ListedPr[] }>('/prs?status=active');
  const pr = await get<PrDetail>('/prs/101');
  const range = `base=${pr.baseSha}&head=${pr.headSha}`;
  const { files } = await get<{ files: ChangedFile[] }>(`/prs/101/files?${range}`);
  const found = await get<FoundPrs>('/prs/search?q=value');
  const runs = await Promise.all([9005, 9006].map((id) => get<RunDetail>(`/runs/${id}`)));
  const code = await get<CodeFile>(`/repos/${pr.repo.id}/file?commit=${pr.headSha}&path=src/values.ts`);
  return {
    me: session.me?.name,
    needsSetup: session.needsSetup,
    pushKey: session.pushKey,
    unread: prs.map((p) => [p.id, p.unread]),
    viewed: files.map((f) => [f.path, f.viewed]),
    drafts: [await get<Draft[]>('/prs/101/drafts'), await get<Draft[]>('/prs/102/drafts')],
    followsPr: (await get<Following>('/prs/101/follow')).following,
    followsRuns: runs.map((r) => [r.id, r.following]),
    merge: [pr.completion.strategy, pr.completion.deleteSource, pr.completion.transitionWorkItems],
    may: [pr.canMerge, pr.canEdit, pr.canBypass, ...runs.flatMap((r) => [r.canRun, r.canCancel])],
    found: found.prs.map((p) => p.id),
    code: code.kind,
  };
}
