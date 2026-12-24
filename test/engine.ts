import { join } from 'node:path';

const command = process.env.ENGINE
  ? [process.env.ENGINE]
  : ['bun', join(import.meta.dir, '../server/desktop/main.ts')];

type Options = { home: string; web: string; env: Record<string, string>; settings?: object };

/** Starts the engine the way the Mac app does: settings on its input, its port on its output. */
export async function startEngine({ home, web, env, settings }: Options) {
  const engine = Bun.spawn(command, {
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'inherit',
    env,
  });
  const first = { home, web, session: 'secret', account: null, project: null, phone: null, ...settings };
  engine.stdin.write(`${JSON.stringify(first)}\n`);
  engine.stdin.flush();
  const line = new TextDecoder().decode((await engine.stdout.getReader().read()).value);
  const origin = `http://127.0.0.1:${JSON.parse(line).port}`;
  const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${origin}/api${path}`, {
      method,
      headers: { cookie: 'ado_pocket=secret', origin, 'content-type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return {
    origin,
    send,
    async ok<T>(method: string, path: string, body?: unknown): Promise<T> {
      const res = await send(method, path, body);
      if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
      return res.json() as Promise<T>;
    },
    close() {
      engine.stdin.end();
      return engine.exited;
    },
  };
}

export type Engine = Awaited<ReturnType<typeof startEngine>>;
