import { Database } from 'bun:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export function openDatabase(dir: string): Database {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, 'app.sqlite');
  const db = new Database(file, { create: true, strict: true });
  chmodSync(file, 0o600);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
  db.exec('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  return db;
}

export function keyValues(db: Database) {
  const read = db.query<{ value: string }, [string]>('SELECT value FROM kv WHERE key = ?');
  const write = db.query(
    'INSERT INTO kv VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
  );
  const drop = db.query('DELETE FROM kv WHERE key = ?');
  return {
    get<T>(key: string): T | null {
      const row = read.get(key);
      return row ? (JSON.parse(row.value) as T) : null;
    },
    set(key: string, value: unknown) {
      write.run(key, JSON.stringify(value));
    },
    remove(key: string) {
      drop.run(key);
    },
  };
}
