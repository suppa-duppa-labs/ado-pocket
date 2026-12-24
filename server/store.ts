import type { Draft, ThreadAnchor } from '../shared/types';
import { keyValues, openDatabase } from './database';

export type Store = ReturnType<typeof openStore>;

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

    close() {
      db.close();
    },
  };
}
