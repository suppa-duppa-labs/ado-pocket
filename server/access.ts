import { keyValues, openDatabase } from './database';

export type Credential = { id: string; publicKey: Uint8Array; counter: number; transports: string[] };
export type PushTarget = { endpoint: string; p256dh: string; auth: string; sessionHash: string };
export type SignedInDevice = { hash: string; device: string; seenAt: number };

export type Access = ReturnType<typeof openAccess>;

export function openAccess(dir: string) {
  const db = openDatabase(dir);
  db.exec(`
    CREATE TABLE IF NOT EXISTS credentials (
      id TEXT PRIMARY KEY, public_key BLOB NOT NULL, counter INTEGER NOT NULL, transports TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, seen_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS push_targets (
      endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
      session_hash TEXT NOT NULL REFERENCES sessions(hash) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS invitations (
      hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL,
      session_hash TEXT REFERENCES sessions(hash) ON DELETE CASCADE
    );
  `);
  const columns = db.query<{ name: string }, []>('PRAGMA table_info(sessions)').all();
  if (!columns.some((c) => c.name === 'device')) {
    db.exec("ALTER TABLE sessions ADD COLUMN device TEXT NOT NULL DEFAULT ''");
  }

  return {
    ...keyValues(db),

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

    addSession(hash: string, device: string) {
      db.query('INSERT INTO sessions (hash, seen_at, device) VALUES (?, ?, ?)').run(hash, Date.now(), device);
    },
    sessions(): SignedInDevice[] {
      return db
        .query<SignedInDevice, []>(
          'SELECT hash, device, seen_at AS seenAt FROM sessions ORDER BY seen_at DESC',
        )
        .all();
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

    invite(hash: string, expiresAt: number, by: string | null = null) {
      db.query('DELETE FROM invitations WHERE expires_at < ?').run(Date.now());
      db.query('INSERT INTO invitations VALUES (?, ?, ?)').run(hash, expiresAt, by);
    },
    takeInvitation(hash: string): { by: string | null } | null {
      return db
        .query<{ by: string | null }, [string, number]>(
          'DELETE FROM invitations WHERE hash = ? AND expires_at > ? RETURNING session_hash AS by',
        )
        .get(hash, Date.now());
    },
    disconnectAll() {
      db.exec('DELETE FROM invitations; DELETE FROM sessions;');
    },

    close() {
      db.close();
    },
  };
}
