import { Database } from 'bun:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Draft, ThreadAnchor } from '../shared/types';

export type Credential = { id: string; publicKey: Uint8Array; counter: number; transports: string[] };
export type PushTarget = { endpoint: string; p256dh: string; auth: string; sessionHash: string };

export type Store = ReturnType<typeof openStore>;

export function openStore(dataDir: string) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = join(dataDir, 'app.sqlite');
  const db = new Database(file, { create: true, strict: true });
  chmodSync(file, 0o600);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS credentials (
      id TEXT PRIMARY KEY, public_key BLOB NOT NULL, counter INTEGER NOT NULL, transports TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, seen_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS push_targets (
      endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
      session_hash TEXT NOT NULL REFERENCES sessions(hash) ON DELETE CASCADE
    );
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

  const getKv = db.query<{ value: string }, [string]>('SELECT value FROM kv WHERE key = ?');
  const setKv = db.query(
    'INSERT INTO kv VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
  );
  const delKv = db.query('DELETE FROM kv WHERE key = ?');

  return {
    get<T>(key: string): T | null {
      const row = getKv.get(key);
      return row ? (JSON.parse(row.value) as T) : null;
    },
    set(key: string, value: unknown) {
      setKv.run(key, JSON.stringify(value));
    },
    remove(key: string) {
      delKv.run(key);
    },

    credentials(): Credential[] {
      return db
        .query<{ id: string; public_key: Uint8Array; counter: number; transports: string }, []>(
          'SELECT * FROM credentials',
        )
        .all()
        .map((r) => ({
          id: r.id,
          publicKey: new Uint8Array(r.public_key),
          counter: r.counter,
          transports: JSON.parse(r.transports),
        }));
    },
    addCredential(c: Credential) {
      db.query('INSERT INTO credentials VALUES (?, ?, ?, ?)').run(
        c.id,
        c.publicKey,
        c.counter,
        JSON.stringify(c.transports),
      );
    },
    setCounter(id: string, counter: number) {
      db.query('UPDATE credentials SET counter = ? WHERE id = ?').run(counter, id);
    },

    addSession(hash: string) {
      db.query('INSERT INTO sessions VALUES (?, ?)').run(hash, Date.now());
    },
    touchSession(hash: string, maxAgeMs: number): boolean {
      const now = Date.now();
      return (
        db
          .query('UPDATE sessions SET seen_at = ? WHERE hash = ? AND seen_at > ?')
          .run(now, hash, now - maxAgeMs).changes > 0
      );
    },
    removeSession(hash: string) {
      db.query('DELETE FROM sessions WHERE hash = ?').run(hash);
    },

    pushTargets(): PushTarget[] {
      return db
        .query<PushTarget, []>('SELECT endpoint, p256dh, auth, session_hash AS sessionHash FROM push_targets')
        .all();
    },
    savePushTarget(t: PushTarget) {
      db.query(
        `INSERT INTO push_targets VALUES (?, ?, ?, ?)
         ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth,
         session_hash = excluded.session_hash`,
      ).run(t.endpoint, t.p256dh, t.auth, t.sessionHash);
    },
    removePushTarget(endpoint: string) {
      db.query('DELETE FROM push_targets WHERE endpoint = ?').run(endpoint);
    },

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
