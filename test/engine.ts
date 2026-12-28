import { join } from 'node:path';
import type { SignInAnswer, SignInPrompt } from '../shared/types';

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
  const first = { home, web, session: 'secret', former: null, tokens: {}, phone: null, ...settings };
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

/** Signs in with Microsoft and answers the account. */
export async function signInOn(engine: Engine, body: object = {}): Promise<string> {
  const { id } = await engine.ok<SignInPrompt>('POST', '/accounts/sign-in', body);
  const answer = await engine.ok<SignInAnswer>('GET', `/accounts/sign-in/${id}`);
  if (answer.state !== 'done') throw new Error(`The sign-in ended as ${answer.state}`);
  return answer.account;
}

export type Engine = Awaited<ReturnType<typeof startEngine>>;
