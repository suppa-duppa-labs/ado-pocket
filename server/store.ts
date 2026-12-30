import type { Draft, ThreadAnchor } from '../shared/types';
import type { RawPr } from './ado/raw';
import { keyValues, openDatabase } from './database';

export type Store = ReturnType<typeof openStore>;
type Followed = 'run' | 'pr';
const PR_AT = "coalesce(json_extract(pr, '$.closedDate'), json_extract(pr, '$.creationDate'))";

export function openStore(dataDir: string) {
  const db = openDatabase(dataDir);
  db.exec(`
    CREATE TABLE IF NOT EXISTS viewed (
      pr_id INTEGER NOT NULL, path TEXT NOT NULL, version TEXT NOT NULL, PRIMARY KEY (pr_id, path)
    );
    CREATE TABLE IF NOT EXISTS activity (
      pr_id INTEGER PRIMARY KEY, active_at INTEGER NOT NULL DEFAULT 0, seen_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS drafts (
      id TEXT PRIMARY KEY, pr_id INTEGER NOT NULL, anchor TEXT, content TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS prs (
      id INTEGER PRIMARY KEY, repo_id TEXT NOT NULL, text TEXT NOT NULL, pr TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS prs_source ON prs (repo_id, json_extract(pr, '$.sourceRefName'));
    CREATE INDEX IF NOT EXISTS prs_at ON prs (${PR_AT}, id);
    CREATE TABLE IF NOT EXISTS follows (kind TEXT NOT NULL, id INTEGER NOT NULL, PRIMARY KEY (kind, id));
  `);

  return {
    ...keyValues(db),

    viewed(prId: number): Map<string, string> {
      const rows = db
        .query<{ path: string; version: string }, [number]>(
          'SELECT path, version FROM viewed WHERE pr_id = ?',
        )
        .all(prId);
      return new Map(rows.map((r) => [r.path, r.version]));
    },
    setViewed(prId: number, files: { path: string; version: string }[], viewed: boolean) {
      const add = db.query(
        'INSERT INTO viewed VALUES (?, ?, ?) ON CONFLICT (pr_id, path) DO UPDATE SET version = excluded.version',
      );
      const drop = db.query('DELETE FROM viewed WHERE pr_id = ? AND path = ?');
      db.transaction(() => {
        for (const f of files) viewed ? add.run(prId, f.path, f.version) : drop.run(prId, f.path);
      })();
    },

    unread(): Set<number> {
      const rows = db
        .query<{ pr_id: number }, []>('SELECT pr_id FROM activity WHERE active_at > seen_at')
        .all();
      return new Set(rows.map((r) => r.pr_id));
    },
    needingMe(): number {
      return this.unread().size + (this.get<number>('toApprove') ?? 0);
    },
    markActive(prId: number) {
      db.query(
        `INSERT INTO activity (pr_id, active_at) VALUES (?, ?)
         ON CONFLICT (pr_id) DO UPDATE SET active_at = excluded.active_at`,
      ).run(prId, Date.now());
    },
    markSeen(prId: number): boolean {
      return (
        db
          .query('UPDATE activity SET seen_at = ? WHERE pr_id = ? AND active_at > seen_at')
          .run(Date.now(), prId).changes > 0
      );
    },

    followed(kind: Followed): Set<number> {
      const rows = db.query<{ id: number }, [string]>('SELECT id FROM follows WHERE kind = ?').all(kind);
      return new Set(rows.map((r) => r.id));
    },
    follow(kind: Followed, id: number) {
      db.query('INSERT OR IGNORE INTO follows VALUES (?, ?)').run(kind, id);
    },
    unfollow(kind: Followed, id: number): boolean {
      return db.query('DELETE FROM follows WHERE kind = ? AND id = ?').run(kind, id).changes > 0;
    },

    drafts(prId: number): Draft[] {
      return db
        .query<{ id: string; anchor: string | null; content: string }, [number]>(
          'SELECT id, anchor, content FROM drafts WHERE pr_id = ? ORDER BY created_at',
        )
        .all(prId)
        .map((r) => ({
          id: r.id,
          prId,
          anchor: r.anchor ? (JSON.parse(r.anchor) as ThreadAnchor) : null,
          content: r.content,
        }));
    },
    saveDraft(d: Draft) {
      db.query(
        `INSERT INTO drafts VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET content = excluded.content, anchor = excluded.anchor`,
      ).run(d.id, d.prId, d.anchor ? JSON.stringify(d.anchor) : null, d.content, Date.now());
    },
    removeDraft(prId: number, id: string) {
      db.query('DELETE FROM drafts WHERE pr_id = ? AND id = ?').run(prId, id);
    },

    savePrs(prs: { id: number; repoId: string; text: string; pr: string }[]) {
      const save = db.query(
        `INSERT INTO prs VALUES (?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET repo_id = excluded.repo_id, text = excluded.text, pr = excluded.pr
         WHERE text != excluded.text OR pr != excluded.pr`,
      );
      db.transaction(() => {
        for (const p of prs) save.run(p.id, p.repoId, p.text, p.pr);
      })();
    },
    pr(id: number): RawPr | null {
      const row = db.query<{ pr: string }, [number]>('SELECT pr FROM prs WHERE id = ?').get(id);
      return row ? (JSON.parse(row.pr) as RawPr) : null;
    },
    prsFrom(repoId: string, sourceRefName: string): RawPr[] {
      return db
        .query<{ pr: string }, [string, string]>(
          "SELECT pr FROM prs WHERE repo_id = ? AND json_extract(pr, '$.sourceRefName') = ? ORDER BY id DESC",
        )
        .all(repoId, sourceRefName)
        .map((r) => JSON.parse(r.pr) as RawPr);
    },
    /** Newest first by when each was closed, or made if it is open; `before` is the last one of the page before. */
    findPrs(
      words: string[],
      repoIds: string[],
      { author = null, before = null }: { author?: string | null; before?: number | null },
      limit: number,
    ): RawPr[] {
      return db
        .query<{ pr: string }, [number | null, string | null, string, string, number]>(
          `SELECT pr FROM prs
           WHERE (?1 IS NULL OR (${PR_AT}, id) < (SELECT ${PR_AT}, id FROM prs WHERE id = ?1))
             AND (?2 IS NULL OR json_extract(pr, '$.createdBy.id') = ?2)
             AND repo_id IN (SELECT value FROM json_each(?3))
             AND NOT EXISTS (SELECT 1 FROM json_each(?4) AS word WHERE instr(prs.text, word.value) = 0)
           ORDER BY ${PR_AT} DESC, id DESC LIMIT ?5`,
        )
        .all(before, author, JSON.stringify(repoIds), JSON.stringify(words), limit)
        .map((r) => JSON.parse(r.pr) as RawPr);
    },
    prTags(): string[] {
      return db
        .query<{ name: string }, []>(
          `SELECT DISTINCT label.value ->> 'name' AS name
           FROM prs, json_each(prs.pr, '$.labels') AS label
           WHERE label.value ->> 'active'`,
        )
        .all()
        .map((r) => r.name);
    },
    forgetPrs() {
      db.exec('DELETE FROM prs');
    },

    close() {
      db.close();
    },
  };
}
